package com.nour.browser

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.util.Base64
import org.json.JSONObject
import java.io.BufferedReader
import java.io.File
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.Executors

class GoogleDriveSync(private val context: Context) {

    private val scope = "https://www.googleapis.com/auth/drive.appdata"
    private val driveBase = "https://www.googleapis.com/drive/v3"
    private val uploadBase = "https://www.googleapis.com/upload/drive/v3"
    private val executor = Executors.newCachedThreadPool()

    private val configFile get() = File(context.filesDir, "google-drive-client.json")
    private val tokenFile get() = File(context.filesDir, "google-drive-token.json")

    @Volatile private var accessToken: String? = null
    @Volatile private var expiresAt: Long = 0L
    @Volatile private var refreshTokenValue: String? = null

    private fun parseClientConfig(raw: String): Pair<String, String> {
        val parsed = try {
            JSONObject(raw)
        } catch (_: Exception) {
            throw IllegalArgumentException("The selected file is not valid JSON.")
        }
        val installed = parsed.optJSONObject("installed")
            ?: throw IllegalArgumentException("Select a Google Desktop OAuth client JSON file.")
        val clientId = installed.optString("client_id", "").trim()
        val clientSecret = installed.optString("client_secret", "").trim()
        if (clientSecret.isEmpty() || !Regex("^[\\w.-]+\\.apps\\.googleusercontent\\.com$").matches(clientId)) {
            throw IllegalArgumentException("Select a Google Desktop OAuth client JSON file.")
        }
        return clientId to clientSecret
    }

    fun hasConfig(): Boolean = try {
        configFile.exists() && parseClientConfig(configFile.readText()).first.isNotEmpty()
    } catch (_: Exception) {
        false
    }

    fun importConfigFromUri(uri: Uri) {
        val raw = context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() }
            ?: throw IllegalArgumentException("Could not read the selected file.")
        parseClientConfig(raw)
        configFile.writeText(raw)
        clearToken()
    }

    private fun loadSavedToken() {
        if (accessToken != null || refreshTokenValue != null) return
        if (!tokenFile.exists()) return
        try {
            val obj = JSONObject(tokenFile.readText())
            accessToken = obj.optString("token", "").ifEmpty { null }
            expiresAt = obj.optLong("expires", 0L)
            refreshTokenValue = obj.optString("refreshToken", "").ifEmpty { null }
        } catch (_: Exception) {
        }
    }

    private fun saveToken() {
        try {
            val obj = JSONObject()
                .put("token", accessToken ?: "")
                .put("expires", expiresAt)
                .put("refreshToken", refreshTokenValue ?: "")
            tokenFile.writeText(obj.toString())
        } catch (_: Exception) {
        }
    }

    private fun clearToken() {
        accessToken = null
        expiresAt = 0L
        refreshTokenValue = null
        runCatching { tokenFile.delete() }
    }

    fun canAutoSync(): Boolean {
        loadSavedToken()
        return (accessToken != null && expiresAt > System.currentTimeMillis()) || !refreshTokenValue.isNullOrEmpty()
    }

    private fun sha256Hex(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun randomBase64Url(bytes: Int): String {
        val buf = ByteArray(bytes)
        SecureRandom().nextBytes(buf)
        return Base64.encodeToString(buf, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

    private fun formPost(urlStr: String, params: Map<String, String>): Pair<Int, String> {
        val conn = URL(urlStr).openConnection() as HttpURLConnection
        conn.requestMethod = "POST"
        conn.connectTimeout = 20_000
        conn.readTimeout = 20_000
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
        val body = params.entries.joinToString("&") { "${enc(it.key)}=${enc(it.value)}" }
        conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
        conn.disconnect()
        return code to text
    }

    private fun refreshAccessToken(refresh: String): String {
        val (clientId, clientSecret) = parseClientConfig(configFile.readText())
        val (code, text) = formPost(
            "https://oauth2.googleapis.com/token",
            mapOf(
                "client_id" to clientId,
                "client_secret" to clientSecret,
                "refresh_token" to refresh,
                "grant_type" to "refresh_token"
            )
        )
        if (code !in 200..299) {
            if (code == 400 || code == 401) clearToken()
            throw IllegalStateException("Google Drive session expired. Tap Connect Google Drive to sign in again.")
        }
        val json = JSONObject(text)
        accessToken = json.getString("access_token")
        expiresAt = System.currentTimeMillis() + (json.optLong("expires_in", 3600L) - 30L) * 1000L
        val newRefresh = json.optString("refresh_token", "")
        if (newRefresh.isNotEmpty()) refreshTokenValue = newRefresh
        saveToken()
        return accessToken!!
    }

    private fun signInInteractive(): String {
        val (clientId, clientSecret) = try {
            parseClientConfig(configFile.readText())
        } catch (_: Exception) {
            throw IllegalStateException("Nour Browser needs a Google desktop OAuth JSON file. Tap \"Select OAuth JSON\" to choose it.")
        }

        val state = randomBase64Url(24)
        val verifier = randomBase64Url(48)
        val challengeBytes = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
        val challenge = Base64.encodeToString(challengeBytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

        val server = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
        server.soTimeout = 180_000
        val redirectUri = "http://127.0.0.1:${server.localPort}/oauth"

        try {
            val authUrl = "https://accounts.google.com/o/oauth2/v2/auth?" +
                "client_id=${enc(clientId)}" +
                "&redirect_uri=${enc(redirectUri)}" +
                "&response_type=code" +
                "&scope=${enc(scope)}" +
                "&state=${enc(state)}" +
                "&code_challenge=${enc(challenge)}" +
                "&code_challenge_method=S256" +
                "&access_type=offline" +
                "&prompt=${enc("consent select_account")}"

            val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(authUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(browserIntent)

            var authCode: String? = null
            while (authCode == null) {
                val socket = server.accept()
                socket.use { s ->
                    val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                    val requestLine = reader.readLine() ?: return@use
                    val pathPart = requestLine.split(" ").getOrNull(1) ?: ""
                    val uri = Uri.parse("http://127.0.0.1$pathPart")
                    val out = s.getOutputStream()
                    if (uri.path != "/oauth" || uri.getQueryParameter("state") != state) {
                        out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
                        out.flush()
                        return@use
                    }
                    val codeParam = uri.getQueryParameter("code")
                    val bodyText = if (!codeParam.isNullOrEmpty()) {
                        "Google responded. Return to Nour Browser to finish connecting."
                    } else {
                        "Google Drive access was declined."
                    }
                    val bodyBytes = bodyText.toByteArray(Charsets.UTF_8)
                    val resp = "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${bodyBytes.size}\r\nConnection: close\r\n\r\n"
                    out.write(resp.toByteArray(Charsets.US_ASCII))
                    out.write(bodyBytes)
                    out.flush()
                    if (codeParam.isNullOrEmpty()) {
                        throw IllegalStateException("Google Drive access was declined.")
                    }
                    authCode = codeParam
                }
            }

            val (code, text) = formPost(
                "https://oauth2.googleapis.com/token",
                mapOf(
                    "client_id" to clientId,
                    "client_secret" to clientSecret,
                    "redirect_uri" to redirectUri,
                    "code" to authCode!!,
                    "code_verifier" to verifier,
                    "grant_type" to "authorization_code"
                )
            )
            if (code !in 200..299) {
                throw IllegalStateException("Google could not complete sign-in. Try connecting again.")
            }
            val result = JSONObject(text)
            accessToken = result.getString("access_token")
            expiresAt = System.currentTimeMillis() + (result.optLong("expires_in", 3600L) - 30L) * 1000L
            val newRefresh = result.optString("refresh_token", "")
            if (newRefresh.isNotEmpty()) refreshTokenValue = newRefresh
            saveToken()
            return accessToken!!
        } finally {
            runCatching { server.close() }
        }
    }

    @Synchronized
    fun authorize(interactive: Boolean): String {
        loadSavedToken()
        if (accessToken != null && expiresAt > System.currentTimeMillis()) return accessToken!!
        val refresh = refreshTokenValue
        if (!refresh.isNullOrEmpty()) {
            return try {
                refreshAccessToken(refresh)
            } catch (e: Exception) {
                if (!interactive) throw e
                signInInteractive()
            }
        }
        if (!interactive) throw IllegalStateException("Google Drive is not connected.")
        return signInInteractive()
    }

    private fun driveRequest(
        urlStr: String,
        method: String = "GET",
        contentType: String? = null,
        body: String? = null,
        interactive: Boolean = true
    ): String {
        val token = authorize(interactive)
        val conn = URL(urlStr).openConnection() as HttpURLConnection
        conn.requestMethod = if (method == "PATCH") "POST" else method
        if (method == "PATCH") conn.setRequestProperty("X-HTTP-Method-Override", "PATCH")
        conn.connectTimeout = 25_000
        conn.readTimeout = 25_000
        conn.setRequestProperty("Authorization", "Bearer $token")
        if (contentType != null) conn.setRequestProperty("Content-Type", contentType)
        if (body != null) {
            conn.doOutput = true
            conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
        conn.disconnect()
        if (code == 401) expiresAt = 0L
        if (code == 403) throw IllegalStateException("Google Drive denied access. Check that the Drive API is enabled in your Google Cloud project.")
        if (code !in 200..299) throw IllegalStateException("Google Drive request failed ($code).")
        return text
    }

    private fun backupFilename(profile: String): String = "nour-browser-${sha256Hex(profile)}.json"

    private fun findBackupId(profile: String, interactive: Boolean): String? {
        val name = backupFilename(profile)
        val q = "name = '$name' and trashed = false"
        val url = "$driveBase/files?spaces=appDataFolder&q=${enc(q)}&fields=${enc("files(id,modifiedTime)")}&orderBy=${enc("modifiedTime desc")}&pageSize=1"
        val files = JSONObject(driveRequest(url, interactive = interactive)).optJSONArray("files") ?: return null
        return if (files.length() > 0) files.getJSONObject(0).optString("id", "").ifEmpty { null } else null
    }

    fun backup(snapshot: JSONObject, interactive: Boolean) {
        val profile = snapshot.getString("profile")
        val existingId = findBackupId(profile, interactive)
        val payload = snapshot.toString()
        if (existingId != null) {
            val url = "$uploadBase/files/${enc(existingId)}?uploadType=media&fields=id"
            driveRequest(url, method = "PATCH", contentType = "application/json; charset=UTF-8", body = payload, interactive = interactive)
            return
        }
        val boundary = randomBase64Url(16)
        val meta = JSONObject()
            .put("name", backupFilename(profile))
            .put("parents", org.json.JSONArray().put("appDataFolder"))
            .put("mimeType", "application/json")
            .toString()
        val multipart = "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$meta\r\n" +
            "--$boundary\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n$payload\r\n" +
            "--$boundary--\r\n"
        val url = "$uploadBase/files?uploadType=multipart&fields=id"
        driveRequest(url, method = "POST", contentType = "multipart/related; boundary=$boundary", body = multipart, interactive = interactive)
    }

    fun restore(profile: String, optional: Boolean): JSONObject? {
        val fileId = findBackupId(profile, interactive = true)
        if (fileId == null) {
            if (optional) return null
            throw IllegalStateException("No Google Drive backup was found for this profile name.")
        }
        val url = "$driveBase/files/${enc(fileId)}?alt=media"
        return JSONObject(driveRequest(url, interactive = true))
    }

    fun restoreLatest(): JSONObject? {
        val q = "name contains 'nour-browser-' and trashed = false"
        val url = "$driveBase/files?spaces=appDataFolder&q=${enc(q)}&fields=${enc("files(id,name,modifiedTime)")}&orderBy=${enc("modifiedTime desc")}&pageSize=20"
        val files = JSONObject(driveRequest(url, interactive = true)).optJSONArray("files") ?: return null
        for (i in 0 until files.length()) {
            val id = files.getJSONObject(i).optString("id", "")
            if (id.isEmpty()) continue
            try {
                val data = JSONObject(driveRequest("$driveBase/files/${enc(id)}?alt=media", interactive = true))
                val prof = data.optString("profile", "").trim()
                if (data.optInt("version", 0) == 1 && prof.isNotEmpty()
                    && !prof.equals("guest", ignoreCase = true)
                    && !prof.startsWith("password-vault\n")
                    && data.optJSONArray("favorites") != null
                ) {
                    return data
                }
            } catch (_: Exception) {
            }
        }
        return null
    }

    fun runAsync(block: () -> JSONObject, onDone: (JSONObject) -> Unit) {
        executor.execute {
            val result = try {
                block()
            } catch (e: Exception) {
                JSONObject().put("ok", false).put("message", e.message ?: "Google Drive error.")
            }
            onDone(result)
        }
    }
}
