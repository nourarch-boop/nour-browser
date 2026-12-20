// Nour Browser tab transport. Only the WireGuard UDP socket uses the host network.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"os"
	"time"

	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

type profile struct{ Private, Public, Psk, Address, DNS, Endpoint, Token string }

var invalid = errors.New("invalid WireGuard profile")

func key(text string) (string, error) {
	data, err := base64.StdEncoding.DecodeString(text)
	if err != nil || len(data) != 32 || bytes.Equal(data, make([]byte, 32)) {
		return "", invalid
	}
	return hex.EncodeToString(data), nil
}

func configure(p profile) (*device.Device, *netstack.Net, error) {
	address, aerr := netip.ParseAddr(p.Address)
	dns, derr := netip.ParseAddr(p.DNS)
	endpoint, eerr := netip.ParseAddrPort(p.Endpoint)
	if aerr != nil || derr != nil || eerr != nil || !address.Is4() || !dns.Is4() || !endpoint.Addr().Is4() || endpoint.Port() == 0 || len(p.Token) < 32 {
		return nil, nil, invalid
	}
	private, err := key(p.Private)
	if err != nil {
		return nil, nil, err
	}
	public, err := key(p.Public)
	if err != nil {
		return nil, nil, err
	}
	cfg := "private_key=" + private + "\npublic_key=" + public + "\n"
	if p.Psk != "" {
		psk, e := key(p.Psk)
		if e != nil {
			return nil, nil, e
		}
		cfg += "preshared_key=" + psk + "\n"
	}
	cfg += "endpoint=" + endpoint.String() + "\nallowed_ip=0.0.0.0/0\npersistent_keepalive_interval=25\n"
	tun, stack, err := netstack.CreateNetTUN([]netip.Addr{address}, []netip.Addr{dns}, 1280)
	if err != nil {
		return nil, nil, err
	}
	dev := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	if dev.IpcSet(cfg) != nil || dev.Up() != nil {
		dev.Close()
		return nil, nil, invalid
	}
	return dev, stack, nil
}

type relay struct {
	token   string
	dial    func(context.Context, string, string) (net.Conn, error)
	forward *httputil.ReverseProxy
}

func newRelay(stack *netstack.Net, token string) *relay {
	p := &relay{token: token}
	p.dial = func(ctx context.Context, network, addr string) (net.Conn, error) {
		limit, cancel := context.WithTimeout(ctx, 18*time.Second)
		defer cancel()
		return stack.DialContext(limit, "tcp4", addr)
	}
	p.forward = &httputil.ReverseProxy{
		Rewrite: func(r *httputil.ProxyRequest) {
			r.Out.Header.Del("Proxy-Authorization")
			r.Out.Header.Del("Proxy-Connection")
			r.Out.Host = r.Out.URL.Host
		},
		Transport: &http.Transport{DialContext: p.dial, DisableCompression: true, MaxIdleConns: 60,
			IdleConnTimeout: 60 * time.Second, ResponseHeaderTimeout: 90 * time.Second},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, e error) {
			http.Error(w, "VPN destination unavailable", 502)
		},
	}
	return p
}

func (p *relay) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	expected := "Basic " + base64.StdEncoding.EncodeToString([]byte("nour:"+p.token))
	if subtle.ConstantTimeCompare([]byte(r.Header.Get("Proxy-Authorization")), []byte(expected)) != 1 {
		w.Header().Set("Proxy-Authenticate", "Basic realm=\"Nour web tabs\"")
		http.Error(w, "Proxy authentication required", 407)
		return
	}
	r.Header.Del("Proxy-Authorization")
	if r.Method != http.MethodConnect {
		if r.URL.Scheme != "http" || r.URL.Host == "" || r.URL.User != nil {
			http.Error(w, "Invalid request", 400)
			return
		}
		p.forward.ServeHTTP(w, r)
		return
	}
	if _, _, err := net.SplitHostPort(r.Host); err != nil {
		http.Error(w, "Invalid destination", 400)
		return
	}
	remote, err := p.dial(r.Context(), "tcp4", r.Host)
	if err != nil {
		http.Error(w, "VPN connection failed", 502)
		return
	}
	defer remote.Close()
	client, buf, err := w.(http.Hijacker).Hijack()
	if err != nil {
		return
	}
	defer client.Close()
	client.SetDeadline(time.Time{})
	if _, err = io.WriteString(client, "HTTP/1.1 200 Connection Established\r\n\r\n"); err != nil {
		return
	}
	go func() {
		io.Copy(remote, buf.Reader)
		if c, ok := remote.(interface{ CloseWrite() error }); ok {
			c.CloseWrite()
		} else {
			remote.Close()
		}
	}()
	io.Copy(client, remote)
}

func run() error {
	reader := bufio.NewReaderSize(os.Stdin, 8192)
	data, err := reader.ReadSlice('\n')
	if err != nil {
		return invalid
	}
	var p profile
	if json.Unmarshal(data, &p) != nil {
		return invalid
	}
	dev, stack, err := configure(p)
	if err != nil {
		return err
	}
	defer dev.Close()
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer ln.Close()
	server := &http.Server{Handler: newRelay(stack, p.Token), ReadHeaderTimeout: 15 * time.Second, IdleTimeout: 100 * time.Second, MaxHeaderBytes: 128 * 1024}
	done := make(chan struct{})
	go func() { io.Copy(io.Discard, reader); close(done) }()
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(ln) }()
	fmt.Println(ln.Addr().(*net.TCPAddr).Port)
	select {
	case <-done:
		return nil
	case err = <-failed:
		return err
	}
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "VPN transport unavailable")
		os.Exit(1)
	}
}
