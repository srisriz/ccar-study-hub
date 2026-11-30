// Sign-in for the CCAR Study Hub. The question data is encrypted (AES-GCM, key from
// PBKDF2-SHA256 over username + password), so it can't be read without a password,
// even from the public repository. The derived key is kept on this device after sign-in.
// The owner's sign-in opens everything. Other users each have a small file in /u/ that
// holds the shared-content key, encrypted with their own username and password; they
// get the shared copy of the CCAR-P kit only.
(function () {
  const SLOT = "ccx-key", SCOPE = "ccx-scope", NAME = "ccx-name", ITER = 310000, enc = new TextEncoder();
  const b64 = u => btoa(String.fromCharCode(...u)), unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  function put(k, v) { for (const s of ["localStorage", "sessionStorage"]) { try { v == null ? window[s].removeItem(k) : window[s].setItem(k, v); if (v != null) return; } catch (e) {} } }
  function get(k) { for (const s of ["localStorage", "sessionStorage"]) { try { const v = window[s].getItem(k); if (v) return v; } catch (e) {} } return null; }
  function clear() { put(SLOT, null); put(SCOPE, null); put(NAME, null); }
  function parts(buf) {
    const u = new Uint8Array(buf);
    if (new TextDecoder().decode(u.subarray(0, 4)) !== "CCX1") throw "format";
    return { salt: u.subarray(4, 20), iv: u.subarray(20, 32), ct: u.subarray(32) };
  }
  const norm = u => String(u).trim().toLowerCase();
  async function derive(user, pass, salt, extractable) {
    const base = await crypto.subtle.importKey("raw", enc.encode(norm(user) + "\n" + pass), "PBKDF2", false, ["deriveKey"]);
    return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: ITER, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
  }
  async function userId(user) { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("ccx-user:" + norm(user)))); return Array.from(h.slice(0, 16), b => b.toString(16).padStart(2, "0")).join(""); }
  async function keyFrom(raw) { return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]); }
  async function seal(raw, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), salt = crypto.getRandomValues(new Uint8Array(16));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, raw instanceof CryptoKey ? raw : await keyFrom(raw), bytes));
    const out = new Uint8Array(32 + ct.length); out.set(enc.encode("CCX1")); out.set(salt, 4); out.set(iv, 20); out.set(ct, 32); return out;
  }
  async function unseal(raw, buf) { const p = parts(buf); return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: p.iv }, raw instanceof CryptoKey ? raw : await keyFrom(raw), p.ct)); }
  const scope = () => get(SLOT) ? (get(SCOPE) || "owner") : null;
  // A shared user has no access to the owner-only kits.
  if (scope() === "shared" && /^\/(bandorini|admin)/.test(location.pathname)) location.replace("/");
  window.CCXAuth = {
    signedIn: () => !!get(SLOT),
    scope,
    name: () => get(NAME),
    async signIn(user, pass) {
      const r = await fetch("/auth.bin", { cache: "no-store" });
      if (!r.ok) throw "network";
      const p = parts(await r.arrayBuffer());
      const key = await derive(user, pass, p.salt, true);
      try { await crypto.subtle.decrypt({ name: "AES-GCM", iv: p.iv }, key, p.ct); }
      catch (e) {
        const f = await fetch("/u/" + await userId(user) + ".bin", { cache: "no-store" });
        if (f.status === 404) throw "auth";
        if (!f.ok) throw "network";
        const q = parts(await f.arrayBuffer());
        let info;
        try { info = JSON.parse(new TextDecoder().decode(new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: q.iv }, await derive(user, pass, q.salt, false), q.ct)))); }
        catch (x) { throw "auth"; }
        clear(); put(SLOT, info.k); put(SCOPE, "shared"); put(NAME, info.n || user.trim()); return;
      }
      clear(); put(SLOT, b64(new Uint8Array(await crypto.subtle.exportKey("raw", key)))); put(SCOPE, "owner");
    },
    signOut() { clear(); },
    async open(buf) {
      const s = get(SLOT); if (!s) throw "auth";
      try { return await unseal(unb64(s), buf); }
      catch (e) { clear(); throw "auth"; }
    },
    toLogin() { location.replace("/?next=" + encodeURIComponent(location.pathname)); },
    // Used by the admin page only; it works only with the owner's key on this device.
    admin: {
      ownerKey() { return scope() === "owner" ? unb64(get(SLOT)) : null; },
      async userFile(user, pass, payload) {
        const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await derive(user, pass, salt, false), enc.encode(JSON.stringify(payload))));
        const out = new Uint8Array(32 + ct.length); out.set(enc.encode("CCX1")); out.set(salt, 4); out.set(iv, 20); out.set(ct, 32);
        return { path: "u/" + await userId(user) + ".bin", bytes: out };
      },
      seal, unseal, b64, unb64
    }
  };
})();
