/* API do backend CEBB (FastAPI + Cloudflare Tunnel) */
(function (global) {
  'use strict';
  var TOKEN_KEY = 'bb_api_token', USER_KEY = 'bb_api_user';
  var API_URL = 'https://harvard-trusted-suggested-motivated.trycloudflare.com'; // Use '' quando o site for servido pelo backend; ou cole a URL do Cloudflare aqui.
  var _user = null;
  function url(p) { return API_URL.replace(/\/$/, '') + p; }
  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function headers(json) { var h = {}; if (json) h['Content-Type'] = 'application/json'; var t = token(); if (t) h.Authorization = 'Bearer ' + t; return h; }
  function user() { if (_user) return _user; try { var x = JSON.parse(localStorage.getItem(USER_KEY)); _user = x || null; return _user; } catch (e) { return null; } }
  function setAuth(t, u) { _user = u || null; try { localStorage.setItem(TOKEN_KEY, t); if (u) localStorage.setItem(USER_KEY, JSON.stringify(u)); } catch (e) {} }
  function logout() { _user = null; try { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); } catch (e) {} }
  async function request(path, options) {
    options = options || {}; options.headers = headers(!!options.json); if (options.json) options.body = JSON.stringify(options.json); delete options.json;
    var controller = new AbortController();
    var timeout = setTimeout(function () { controller.abort(); }, 8000);
    options.signal = controller.signal;
    var r = await fetch(url(path), options);
    clearTimeout(timeout);
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok) throw new Error(data.detail || 'Erro ao conectar ao servidor');
    return data;
  }
  async function register(d) {
    var fd = new FormData(); Object.keys(d).forEach(function (k) { if (k !== 'photo') fd.append(k, d[k]); }); fd.append('photo', d.photo);
    var r = await fetch(url('/api/auth/register'), { method: 'POST', body: fd });
    var data = await r.json().catch(function () { return {}; }); if (!r.ok) throw new Error(data.detail || 'Não foi possível criar a conta');
    setAuth(data.token, data.user);
    return data.user;
  }
  async function login(username, password) {
    var data = await request('/api/auth/login', { method: 'POST', json: { username: username, password: password } });
    setAuth(data.token, data.user);
    return data.user;
  }
  async function me() { var data = await request('/api/me'); setAuth(token(), data); return data; }
  function setApiUrl(v) { API_URL = v ? v.replace(/\/$/, '') : ''; return API_URL; }
  global.CebbApi = { url: url, base: function () { return API_URL; }, setApiUrl: setApiUrl, register: register, login: login, me: me, logout: logout, user: user, request: request, token: token };
})(window);
