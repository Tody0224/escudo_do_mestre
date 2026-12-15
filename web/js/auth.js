"use strict";
var EscudoAuth = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/client/auth.ts
  var auth_exports = {};
  __export(auth_exports, {
    getCachedToken: () => getCachedToken,
    getCurrentUser: () => getCurrentUser,
    getToken: () => getToken,
    loginWithPassword: () => loginWithPassword,
    onAuthChange: () => onAuthChange,
    registerWithPassword: () => registerWithPassword,
    signOutUser: () => signOutUser,
    switchRole: () => switchRole
  });
  var cachedToken = "";
  var currentUser = null;
  var listeners = /* @__PURE__ */ new Set();
  function notifyListeners() {
    for (const listener of listeners) {
      listener(currentUser, cachedToken);
    }
  }
  function setMemorySession(user, token) {
    currentUser = user;
    cachedToken = token;
  }
  async function postAuthJson(url, payload, bearerToken) {
    const headers = { "Content-Type": "application/json" };
    if (bearerToken) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload)
    });
    const contentType = (res.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
    if (contentType !== "application/json") {
      throw new Error(`O servidor respondeu sem JSON (${res.status}).`);
    }
    const data = await res.json();
    if (!res.ok || !data.user || !data.token) {
      throw new Error(data.error || `Falha na autentica\xE7\xE3o (${res.status}).`);
    }
    return { user: data.user, token: data.token };
  }
  async function getToken() {
    return cachedToken;
  }
  function getCachedToken() {
    return cachedToken;
  }
  function getCurrentUser() {
    return currentUser;
  }
  async function registerWithPassword(input) {
    const normalizedRole = input.role === "player" ? "player" : "mestre";
    const session = await postAuthJson("/api/auth/register", {
      username: input.username,
      password: input.password,
      display_name: input.displayName || "",
      role: normalizedRole
    });
    setMemorySession(session.user, session.token);
    notifyListeners();
    return session;
  }
  async function loginWithPassword(input) {
    const normalizedRole = input.role === "player" ? "player" : input.role === "mestre" ? "mestre" : void 0;
    const session = await postAuthJson("/api/auth/login", {
      username: input.username,
      password: input.password,
      ...normalizedRole ? { role: normalizedRole } : {}
    });
    setMemorySession(session.user, session.token);
    notifyListeners();
    return session;
  }
  async function switchRole(role) {
    if (!cachedToken) {
      throw new Error("Sess\xE3o expirada. Entre novamente para continuar.");
    }
    const normalizedRole = role === "player" ? "player" : "mestre";
    const session = await postAuthJson(
      "/api/auth/session",
      { role: normalizedRole },
      cachedToken
    );
    setMemorySession(session.user, session.token);
    return session;
  }
  async function signOutUser() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
    }
    setMemorySession(null, "");
    notifyListeners();
  }
  function onAuthChange(callback) {
    listeners.add(callback);
    callback(currentUser, cachedToken);
    return () => {
      listeners.delete(callback);
    };
  }
  return __toCommonJS(auth_exports);
})();
