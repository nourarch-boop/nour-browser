package main

import (
	"bufio"
	"crypto/ecdh"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"testing"
	"time"

	"golang.org/x/net/dns/dnsmessage"
	"golang.zx2c4.com/wireguard/conn"
	"golang.zx2c4.com/wireguard/device"
	"golang.zx2c4.com/wireguard/tun/netstack"
)

func TestThroughWireGuard(t *testing.T) {
	clientKey, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal("test key unavailable")
	}
	serverKey, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal("test key unavailable")
	}
	addr := netip.MustParseAddr("10.83.0.1")
	tun, stack, e := netstack.CreateNetTUN([]netip.Addr{addr}, nil, 1280)
	if e != nil {
		t.Fatal(e)
	}
	dev := device.NewDevice(tun, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	defer dev.Close()
	if dev.IpcSet("private_key="+hex.EncodeToString(serverKey.Bytes())+"\nlisten_port=0\npublic_key="+hex.EncodeToString(clientKey.PublicKey().Bytes())+"\nallowed_ip=10.83.0.2/32\n") != nil || dev.Up() != nil {
		t.Fatal("local peer setup failed")
	}
	state, e := dev.IpcGet()
	if e != nil {
		t.Fatal(e)
	}
	port := ""
	for _, l := range strings.Split(state, "\n") {
		if strings.HasPrefix(l, "listen_port=") {
			port = strings.TrimPrefix(l, "listen_port=")
		}
	}
	dns, e := stack.ListenUDP(&net.UDPAddr{IP: net.IP(addr.AsSlice()), Port: 53})
	if e != nil {
		t.Fatal(e)
	}
	defer dns.Close()
	answered := make(chan bool, 1)
	go func() {
		data := make([]byte, 2048)
		for {
			n, remote, e := dns.ReadFrom(data)
			if e != nil {
				return
			}
			var message dnsmessage.Message
			if message.Unpack(data[:n]) != nil || len(message.Questions) != 1 {
				continue
			}
			q := message.Questions[0]
			if q.Name.String() != "example.com." {
				continue
			}
			message.Header.Response = true
			message.Header.RecursionAvailable = true
			if q.Type == dnsmessage.TypeA {
				message.Answers = []dnsmessage.Resource{{Header: dnsmessage.ResourceHeader{Name: q.Name, Type: q.Type, Class: q.Class, TTL: 30}, Body: &dnsmessage.AResource{A: addr.As4()}}}
				select {
				case answered <- true:
				default:
				}
			}
			bytes, _ := message.Pack()
			dns.WriteTo(bytes, remote)
		}
	}()
	remote, e := stack.ListenTCPAddrPort(netip.AddrPortFrom(addr, 443))
	if e != nil {
		t.Fatal(e)
	}
	tlsServer := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Proxy-Authorization") != "" {
			t.Error("credential in forwarded request")
		}
		fmt.Fprint(w, "Encrypted tab test")
	}))
	tlsServer.Listener.Close()
	tlsServer.Listener = remote
	tlsServer.StartTLS()
	defer tlsServer.Close()
	token := strings.Repeat("Z", 40)
	profile := profile{Address: "10.83.0.2", DNS: addr.String(), Endpoint: "127.0.0.1:" + port, Private: base64.StdEncoding.EncodeToString(clientKey.Bytes()), Public: base64.StdEncoding.EncodeToString(serverKey.PublicKey().Bytes()), Token: token}
	local, network, e := configure(profile)
	if e != nil {
		t.Fatal(e)
	}
	defer local.Close()
	relay := httptest.NewServer(newRelay(network, token))
	defer relay.Close()
	noAuth, e := http.Get(relay.URL)
	if e != nil {
		t.Fatal(e)
	}
	noAuth.Body.Close()
	if noAuth.StatusCode != 407 {
		t.Fatal("local proxy should require credentials")
	}
	peer, e := net.DialTimeout("tcp", relay.Listener.Addr().String(), time.Second*2)
	if e != nil {
		t.Fatal(e)
	}
	defer peer.Close()
	peer.SetDeadline(time.Now().Add(time.Second * 12))
	fmt.Fprintf(peer, "CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\nProxy-Authorization: Basic %s\r\n\r\n", base64.StdEncoding.EncodeToString([]byte("nour:"+token)))
	r, e := http.ReadResponse(bufio.NewReader(peer), &http.Request{Method: "CONNECT"})
	if e != nil || r.StatusCode != 200 {
		t.Fatalf("CONNECT failed %v", e)
	}
	pool := x509.NewCertPool()
	pool.AddCert(tlsServer.Certificate())
	secured := tls.Client(peer, &tls.Config{RootCAs: pool, ServerName: "example.com", MinVersion: tls.VersionTLS12})
	defer secured.Close()
	if e := secured.Handshake(); e != nil {
		t.Fatal(e)
	}
	fmt.Fprint(secured, "GET / HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n")
	reply, e := http.ReadResponse(bufio.NewReader(secured), nil)
	if e != nil {
		t.Fatal(e)
	}
	body, e := io.ReadAll(reply.Body)
	if e != nil || string(body) != "Encrypted tab test" {
		t.Fatal("TLS transfer failed")
	}
	select {
	case <-answered:
	default:
		t.Fatal("No tunnel DNS request")
	}
	t.Log("Verified authenticated proxy, tunnel DNS, HTTPS CONNECT and pinned local TLS content")
}
