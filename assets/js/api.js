/* ============================================================
   Cliente da API do CEBB
   - URL configurável em assets/data/api-config.json (sem cache)
   - timeout, retry com backoff e mensagens de erro em português
   - token salvo no navegador; sessões continuam no servidor
   ============================================================ */
(function (global) {
  'use strict';

  var TOKEN_KEY = 'cebb_token_v2';
  var USER_KEY = 'cebb_user_v2';
  var DEFAULT_CONFIG = { apiUrl: '', requestTimeoutMs: 15000, maxRetries: 2 };
  var INIT_TIMEOUT_MS = 5000;

  var config = { apiUrl: '', requestTimeoutMs: 15000, maxRetries: 2 };
  var base = '';
  var configError = '';
  var configLoaded = false;
  var initPromise = null;
  var _user;

  var script = document.currentScript;
  var scriptSrc = script && script.src ? script.src : '';
  var siteBase = scriptSrc
    ? scriptSrc.replace(/\/assets\/js\/api\.js(?:\?[^#]*)?$/, '/')
    : '';
  if (!siteBase) {
    try {
      siteBase = new URL('./', location.href).href;
      if (!/\/assets\/js\/api\.js/.test(location.href)) {
        // admin/index.html ou outra página: sobe até a raiz do site.
        siteBase = new URL('../', location.href).href;
      }
    } catch (e) {
      siteBase = '';
    }
  }

  function makeError(message, code, statusCode, meta, retryAfter) {
    var error = new Error(message);
    error.name = 'CebbApiError';
    error.code = code || 'api';
    error.status = statusCode || 0;
    error.meta = meta || null;
    error.retryAfter = retryAfter || 0;
    return error;
  }

  function isGithubPages() {
    return /(^|\.)github\.io$/i.test(location.hostname || '');
  }

  function baseForEmptyConfig() {
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      var host = location.hostname || '';
      var port = location.port || '';
      var isLocal = host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
      if (isLocal && port && port !== '8000' && port !== '80' && port !== '443') {
        return 'http://127.0.0.1:8000';
      }
      return '';
    }
    return 'http://127.0.0.1:8000';
  }

  function numberOr(value, fallback, min, max) {
    var n = Number(value);
    if (!isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function applyConfig(raw) {
    raw = raw && typeof raw === 'object' ? raw : {};
    config = {
      apiUrl: typeof raw.apiUrl === 'string' ? raw.apiUrl.trim().replace(/\/+$/, '') : '',
      requestTimeoutMs: numberOr(raw.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs, 2000, 120000),
      maxRetries: numberOr(raw.maxRetries, DEFAULT_CONFIG.maxRetries, 0, 5)
    };
    configError = '';
    if (config.apiUrl) {
      if (!/^https?:\/\//i.test(config.apiUrl)) {
        configError = 'A URL da API em assets/data/api-config.json é inválida. Use https://...';
        base = '';
      } else {
        base = config.apiUrl;
      }
    } else {
      base = baseForEmptyConfig();
      if (!base && isGithubPages()) {
        configError = 'A URL da API ainda não foi configurada em assets/data/api-config.json.';
      }
    }
  }

  function loadConfig() {
    if (initPromise) return initPromise;
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, INIT_TIMEOUT_MS);
    var url = siteBase + 'assets/data/api-config.json?ts=' + Date.now();
    initPromise = fetch(url, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal
    }).then(function (response) {
      if (!response.ok) {
        if (response.status !== 404) throw new Error('HTTP ' + response.status);
        configLoaded = true;
        return {};
      }
      return response.json();
    }).catch(function () {
      return {};
    }).then(function (raw) {
      clearTimeout(timer);
      applyConfig(raw);
      // 404/arquivo ausente em um backend no mesmo domínio continua funcionando.
      if (!configLoaded) configLoaded = true;
      return config;
    });
    return initPromise;
  }

  function init() {
    return loadConfig();
  }

  function reinit() {
    initPromise = null;
    configLoaded = false;
    return loadConfig();
  }

  function token() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }

  function getStoredUser() {
    try {
      var value = JSON.parse(localStorage.getItem(USER_KEY) || 'null');
      return value && typeof value === 'object' ? value : null;
    } catch (e) {
      return null;
    }
  }

  function user() {
    if (_user === undefined) _user = getStoredUser();
    return _user;
  }

  function setAuth(t, u) {
    _user = u || null;
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t);
      if (u) localStorage.setItem(USER_KEY, JSON.stringify(u));
      else localStorage.removeItem(USER_KEY);
    } catch (e) { /* armazenamento bloqueado: a sessão vale só nesta aba */ }
  }

  function clearAuth() {
    _user = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    } catch (e) { /* ignora */ }
  }

  function logout() {
    var oldToken = token();
    clearAuth();
    if (!oldToken) return;
    // Avisa o servidor sem bloquear a navegação. Se falhar, a sessão expira sozinha.
    try {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, 5000);
      fetch((base || baseForEmptyConfig()) + '/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + oldToken },
        credentials: 'omit',
        cache: 'no-store',
        signal: controller.signal
      }).catch(function () {}).then(function () { clearTimeout(timer); });
    } catch (e) { /* ignora */ }
  }

  function url(path) {
    if (/^https?:\/\//i.test(path)) return path;
    return (base || '') + path;
  }

  function asset(value) {
    if (!value) return '';
    var s = String(value);
    if (/^(https?:|data:|blob:|\/\/)/i.test(s)) return s;
    if (s.charAt(0) === '/') return (base || '') + s;
    return s;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function messageFromPayload(payload, status) {
    var detail = payload && Object.prototype.hasOwnProperty.call(payload, 'detail') ? payload.detail : payload;
    if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
      return {
        message: detail.message || detail.detail || 'Não foi possível concluir a operação.',
        meta: detail
      };
    }
    if (Array.isArray(detail)) {
      var first = detail[0] || {};
      return { message: first.msg || 'Dados inválidos.', meta: detail };
    }
    if (detail) return { message: String(detail), meta: null };
    if (status === 401) return { message: 'Sua sessão expirou. Entre novamente.', meta: null };
    if (status === 403) return { message: 'Você não tem permissão para esta ação.', meta: null };
    if (status === 404) return { message: 'Endereço da API não encontrado. Confira assets/data/api-config.json.', meta: null };
    if (status === 413) return { message: 'Arquivo grande demais.', meta: null };
    if (status === 429) return { message: 'Muitas tentativas. Aguarde um pouco.', meta: null };
    if (status >= 500) return { message: 'O servidor está temporariamente indisponível. Tente novamente.', meta: null };
    return { message: 'Não foi possível concluir a operação.', meta: null };
  }

  function shouldRetryStatus(status) {
    return status === 408 || status === 425 || status === 429 || status >= 500;
  }

  function parseResponse(response) {
    var contentType = response.headers.get('content-type') || '';
    if (response.status === 204) return Promise.resolve(null);
    if (contentType.indexOf('json') >= 0) {
      return response.json().catch(function () { return null; });
    }
    return response.text().then(function (text) {
      if (!text) return null;
      try { return JSON.parse(text); } catch (e) { return text; }
    });
  }

  async function performFetch(path, options) {
    var method = (options.method || 'GET').toUpperCase();
    var retries = options.retries;
    if (retries == null) retries = /^(GET|HEAD)$/.test(method) ? config.maxRetries : 0;
    retries = Math.max(0, Math.min(5, Number(retries) || 0));
    var timeoutMs = options.timeoutMs || config.requestTimeoutMs;
    var useAuth = options.auth !== false;
    var requestHeaders = {};
    var h;
    for (h in (options.headers || {})) {
      if (Object.prototype.hasOwnProperty.call(options.headers, h)) requestHeaders[h] = options.headers[h];
    }
    if (options.json !== undefined) {
      requestHeaders['Content-Type'] = 'application/json';
    }
    var requestToken = useAuth ? token() : '';
    if (requestToken) requestHeaders.Authorization = 'Bearer ' + requestToken;

    if (configError) throw makeError(configError, 'config');
    var target = url(path);
    var lastError = null;
    var totalAttempts = retries + 1;

    for (var attempt = 0; attempt < totalAttempts; attempt++) {
      var controller = new AbortController();
      var timer = setTimeout(function () { controller.abort(); }, timeoutMs);
      var response;
      try {
        var init = {
          method: method,
          headers: requestHeaders,
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal
        };
        if (options.json !== undefined) init.body = JSON.stringify(options.json);
        else if (options.body !== undefined) init.body = options.body;
        response = await fetch(target, init);
      } catch (fetchError) {
        clearTimeout(timer);
        var aborted = fetchError && fetchError.name === 'AbortError';
        lastError = makeError(
          aborted
            ? 'O servidor demorou para responder. Verifique a conexão e tente novamente.'
            : 'Não foi possível conectar ao servidor da escola. Verifique sua internet e a URL da API.',
          aborted ? 'timeout' : 'network'
        );
        if (attempt < totalAttempts - 1) {
          await sleep(350 * Math.pow(2, attempt) + Math.random() * 250);
          continue;
        }
        throw lastError;
      }
      clearTimeout(timer);
      var payload = await parseResponse(response);
      if (response.ok) {
        return options.raw ? { data: payload, response: response } : payload;
      }
      var parsed = messageFromPayload(payload, response.status);
      var retryAfter = 0;
      var retryHeader = response.headers.get('retry-after');
      if (retryHeader) retryAfter = Number(retryHeader) || 0;
      lastError = makeError(
        parsed.message,
        'http_' + response.status,
        response.status,
        parsed.meta,
        retryAfter
      );
      if (response.status === 401 && useAuth && requestToken) {
        clearAuth();
        try { global.dispatchEvent(new CustomEvent('cebb:auth-expired')); } catch (e) {}
      }
      if (attempt < totalAttempts - 1 && shouldRetryStatus(response.status)) {
        var wait = retryAfter ? retryAfter * 1000 : 350 * Math.pow(2, attempt) + Math.random() * 250;
        await sleep(Math.min(15000, wait));
        continue;
      }
      throw lastError;
    }
    throw lastError || makeError('Não foi possível concluir a operação.');
  }

  function request(path, options) {
    options = options || {};
    return init().then(function () {
      return performFetch(path, options);
    });
  }

  function register(data) {
    if (!data.photo) return Promise.reject(makeError('Escolha uma foto de perfil para criar a conta.', 'validation'));
    var fd = new FormData();
    ['name', 'username', 'email', 'password', 'role'].forEach(function (key) {
      if (data[key] !== undefined && data[key] !== null) fd.append(key, data[key]);
    });
    fd.append('photo', data.photo, data.photo.name || 'foto.jpg');
    return request('/api/auth/register', {
      method: 'POST',
      body: fd,
      auth: false,
      retries: 0,
      timeoutMs: 45000
    }).then(function (result) {
      setAuth(result.token, result.user);
      return result.user;
    });
  }

  function login(username, password) {
    return request('/api/auth/login', {
      method: 'POST',
      json: { username: username, password: password },
      auth: false,
      retries: 0
    }).then(function (result) {
      setAuth(result.token, result.user);
      return result.user;
    });
  }

  function me() {
    return request('/api/me', { auth: true, retries: 1 }).then(function (u) {
      setAuth(token(), u);
      return u;
    });
  }

  function health() {
    return request('/api/health', { auth: false, retries: 2, timeoutMs: 8000 });
  }

  function fetchContent() {
    return request('/api/content', { auth: false, retries: config.maxRetries, timeoutMs: 12000 });
  }

  function upload(file, filename) {
    if (!token()) return Promise.reject(makeError('Entre no painel para enviar imagens.', 'auth'));
    var fd = new FormData();
    fd.append('file', file, filename || file.name || 'imagem.webp');
    return request('/api/uploads', {
      method: 'POST',
      body: fd,
      timeoutMs: 45000,
      retries: 0
    });
  }

  function downloadFile(path) {
    return init().then(function () {
      var headers = { Authorization: 'Bearer ' + token() };
      return fetch(url(path), { method: 'GET', headers: headers, credentials: 'omit', cache: 'no-store' })
        .then(function (response) {
          if (!response.ok) {
            return parseResponse(response).then(function (payload) {
              var parsed = messageFromPayload(payload, response.status);
              throw makeError(parsed.message, 'http_' + response.status, response.status, parsed.meta);
            });
          }
          var disposition = response.headers.get('content-disposition') || '';
          var match = /filename="?([^";]+)"?/i.exec(disposition);
          return response.blob().then(function (blob) {
            return { blob: blob, filename: match ? match[1] : 'download' };
          });
        });
    });
  }

  global.CebbApi = {
    init: init,
    reinit: reinit,
    login: login,
    register: register,
    logout: logout,
    me: me,
    user: user,
    setUser: setAuth,
    clearAuth: clearAuth,
    token: token,
    request: request,
    health: health,
    fetchContent: fetchContent,
    upload: upload,
    download: downloadFile,
    url: url,
    asset: asset,
    base: function () { return base; },
    config: function () { return { apiUrl: base, loaded: configLoaded, error: configError }; },
    error: makeError
  };
})(window);
