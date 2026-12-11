(function () {
  'use strict';

  const PALETTE = [
    '#6366f1', '#0ea5e9', '#22c55e', '#f59e0b',
    '#ec4899', '#14b8a6', '#f97316', '#8b5cf6',
  ];

  let dt          = null;
  let currentYear = null;
  let currentView = (/(?:^|; )plexstats_view=([^;]+)/.exec(document.cookie) || [])[1] || 'lg';
  if (currentView === 'md') currentView = 'lg';
  let allRequests = [];
  let usersCache  = [];
  let currentDetailFilter = 'all';
  let refreshCooldownTimer = null;
  let mainStatsLoadedForYear = null;
  const DETAIL_USER_KEY = 'plexstats_detail_user_id';

  // -- Helpers --

  function esc(str) {
    const d = document.createElement('div');
    d.appendChild(document.createTextNode(str == null ? '' : str));
    return d.innerHTML;
  }

  function colorFor(name) {
    let h = 0;
    for (let i = 0; i < name.length; i++) {
      h = (name.codePointAt(i) ?? 0) + ((h << 5) - h);
    }
    return PALETTE[Math.abs(h) % PALETTE.length];
  }

  function avatarHtml(user) {
    if (user.avatar) {
      return '<img src="' + esc(user.avatar) + '" class="user-avatar me-2" alt="" loading="lazy">';
    }
    const initial = (user.displayName || '?')[0].toUpperCase();
    const bg = colorFor(user.displayName || '');
    return '<span class="avatar-fallback me-2" style="background:' + bg + '">' + initial + '</span>';
  }

  function formatRequestDate(value) {
    if (!value) return 'N/D';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'N/D';
    return date.toLocaleDateString('es-ES');
  }

  function watchStatus(r) {
    if (r.watched)     return { css: 'success',   text: 'Vista' };
    if (!r.available)  return { css: 'secondary', text: 'Pendiente' };
    return { css: 'muted', text: 'No vista' };
  }

  function typeBadge(userType, permissions) {
    if ((permissions & 2) === 2) return '<span class="badge bg-danger">Admin</span>';
    if (userType === 2)          return '<span class="badge bg-info text-dark">Local</span>';
    return '<span class="badge bg-secondary">Plex</span>';
  }

  function detailUserIdFromHash() {
    const m = /^#user-(\d+)$/.exec(globalThis.location.hash);
    if (!m) return null;
    const id = Number.parseInt(m[1], 10);
    return Number.isInteger(id) ? id : null;
  }

  function openDetailFromUserId(userId) {
    const user = usersCache.find(function (u) { return u.id === userId; });
    if (!user) return false;
    loadDetail(user.id, user.displayName, user.avatar, false);
    return true;
  }

  function requestedDetailUserId() {
    const hashUserId = detailUserIdFromHash();
    if (hashUserId !== null) {
      return hashUserId;
    }

    const persistedDetailUserId = Number.parseInt(globalThis.sessionStorage.getItem(DETAIL_USER_KEY) || '', 10);
    return Number.isInteger(persistedDetailUserId) ? persistedDetailUserId : null;
  }

  function updateRefreshButton(lockedUntil) {
    const button = document.getElementById('refreshCacheBtn');
    const label = document.getElementById('refreshCacheBtnLabel');
    if (!button || !label) {
      return;
    }

    if (refreshCooldownTimer !== null) {
      globalThis.clearTimeout(refreshCooldownTimer);
      refreshCooldownTimer = null;
    }

    const now = Math.floor(Date.now() / 1000);
    const remaining = Math.max(0, lockedUntil - now);

    if (remaining <= 0) {
      button.disabled = false;
      label.textContent = 'Refrescar';
      return;
    }

    button.disabled = true;
    label.textContent = 'Refrescar (' + remaining + ' s)';
    refreshCooldownTimer = globalThis.setTimeout(function () {
      updateRefreshButton(lockedUntil);
    }, 1000);
  }

  function refreshCache() {
    const button = document.getElementById('refreshCacheBtn');
    if (!button || button.disabled) {
      return;
    }

    button.disabled = true;

    fetch('api/cache/refresh', { method: 'POST' })
      .then(function (r) {
        return r.json().then(function (data) {
          if (!r.ok) {
            throw data;
          }
          return data;
        });
      })
      .then(function (data) {
        updateRefreshButton(data.lockedUntil || 0);
        load(currentYear);
      })
      .catch(function (err) {
        if (err?.lockedUntil) {
          updateRefreshButton(err.lockedUntil);
          return;
        }

        button.disabled = false;
        const el = document.getElementById('errorState');
        el.textContent = 'Error al refrescar la caché.';
        el.classList.remove('d-none');
      });
  }

  // -- Vista principal --

  function showMainView() {
    document.getElementById('detailView').classList.add('d-none');
    document.getElementById('mainView').classList.remove('d-none');
    document.getElementById('loadingState').classList.add('d-none');
    document.getElementById('tableCard').classList.remove('d-none');
    document.getElementById('statsRow').classList.remove('d-none');
    document.getElementById('errorState').classList.add('d-none');
  }

  function showLoadingView() {
    document.getElementById('detailView').classList.add('d-none');
    document.getElementById('mainView').classList.remove('d-none');
    document.getElementById('loadingState').classList.remove('d-none');
    document.getElementById('tableCard').classList.add('d-none');
    document.getElementById('errorState').classList.add('d-none');
    document.getElementById('statsRow').classList.add('d-none');
  }

  // -- Pipeline de carga en 3 pasos --

  function loadMainStats(year) {
    return fetch('api/request-counts?year=' + encodeURIComponent(year))
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (data.error) throw new Error(data.error);
        updateRequestCounts(data.byUser, data.total, data.active);
        updatePendingCounts(data.pendingByUser, data.pendingTotal);

        return fetch('api/watch-counts?year=' + encodeURIComponent(year));
      })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (data.error) throw new Error(data.error);
        updateWatchCounts(data.byUser, data.total);
        updateUnwatchedCounts(data.unwatchedByUser, data.unwatchedTotal);
        mainStatsLoadedForYear = year;
      });
  }

  function ensureMainStatsLoaded() {
    if (currentYear === null || mainStatsLoadedForYear === currentYear) {
      return;
    }

    loadMainStats(currentYear)
      .catch(function (err) {
        const el = document.getElementById('errorState');
        el.textContent = 'Error al cargar datos: ' + err.message;
        el.classList.remove('d-none');
      });
  }

  function load(year) {
    currentYear = year;
    mainStatsLoadedForYear = null;
    showLoadingView();
    document.getElementById('headerYear').textContent = year;

    const requestedUserId = requestedDetailUserId();
    if (requestedUserId !== null) {
      if (dt) {
        dt.destroy();
        dt = null;
      }
      document.getElementById('usersTableBody').innerHTML = '';
      loadDetail(requestedUserId, '', '', false);
      return;
    }

    if (dt) {
      dt.destroy();
      dt = null;
    }
    document.getElementById('usersTableBody').innerHTML = '';

    // Paso 1: usuarios
    fetch('api/users')
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (data.error) throw new Error(data.error);
        renderUsersTable(data.users);
        initDataTable();

        return loadMainStats(year);
      })
      .catch(function (err) {
        document.getElementById('loadingState').classList.add('d-none');
        document.getElementById('tableCard').classList.add('d-none');
        document.getElementById('statsRow').classList.add('d-none');
        const el = document.getElementById('errorState');
        el.textContent = 'Error al cargar datos: ' + err.message;
        el.classList.remove('d-none');
      });
  }

  function renderUsersTable(users) {
    usersCache = users;
    const spinner = '<span class="spinner-border spinner-border-sm text-muted" aria-hidden="true"></span>';
    const tbody   = document.getElementById('usersTableBody');

    users.forEach(function (u, i) {
      const rowCls = (typeof CURRENT_USER_ID !== 'undefined' && u.id === CURRENT_USER_ID) ? ' class="row-me"' : '';
      tbody.insertAdjacentHTML('beforeend',
        '<tr' + rowCls + ' style="cursor:pointer" data-user-id="' + u.id + '" data-user-name="' + esc(u.displayName) + '" data-avatar="' + esc(u.avatar) + '">' +
          '<td class="ps-3 text-muted small">' + (i + 1) + '</td>' +
          '<td>' +
            '<div class="d-flex align-items-center">' +
              avatarHtml(u) +
              '<span class="fw-semibold">' + esc(u.displayName) + '</span>' +
            '</div>' +
          '</td>' +
          '<td class="text-muted small">' + esc(u.email) + '</td>' +
          '<td>' + typeBadge(u.userType, u.permissions) + '</td>' +
          '<td class="text-end"><span id="req-' + u.id + '" class="req-count">' + spinner + '</span></td>' +
          '<td class="text-end"><span id="watch-' + u.id + '" class="req-count">' + spinner + '</span></td>' +
          '<td class="text-end"><span id="unwatched-' + u.id + '" class="req-count">' + spinner + '</span></td>' +
          '<td class="text-end"><span id="pending-' + u.id + '" class="req-count">' + spinner + '</span></td>' +
          '<td class="text-end pe-3 text-muted">' + u.requestCount + '</td>' +
        '</tr>'
      );
    });

    document.getElementById('statUsers').textContent   = users.length;
    document.getElementById('statActive').textContent  = '—';
    document.getElementById('statTotal').textContent   = '—';
    document.getElementById('statWatched').textContent = '—';
    document.getElementById('statsRow').classList.remove('d-none');
    document.getElementById('loadingState').classList.add('d-none');
    document.getElementById('tableCard').classList.remove('d-none');
  }

  function updateRequestCounts(byUser, total, active) {
    document.querySelectorAll('[id^="req-"]').forEach(function (span) {
      const uid   = span.id.slice(4);
      const count = byUser[uid] || 0;
      span.className   = 'req-count' + (count === 0 ? ' zero' : ' text-primary');
      span.textContent = count;
    });
    document.getElementById('statTotal').textContent  = total.toLocaleString('es-ES');
    document.getElementById('statActive').textContent = active;
  }

  function updatePendingCounts(byUser, total) {
    document.querySelectorAll('[id^="pending-"]').forEach(function (span) {
      const uid   = span.id.slice(8);
      const count = byUser[uid] || 0;
      span.className   = 'req-count' + (count === 0 ? ' zero' : ' text-info');
      span.textContent = count;
    });
  }

  function updateWatchCounts(byUser, total) {
    document.querySelectorAll('[id^="watch-"]').forEach(function (span) {
      const uid   = span.id.slice(6);
      const count = byUser[uid] || 0;
      span.className   = 'req-count' + (count === 0 ? ' zero' : ' text-success');
      span.textContent = count;
    });
    document.getElementById('statWatched').textContent = total.toLocaleString('es-ES');
  }

  function updateUnwatchedCounts(byUser, total) {
    document.querySelectorAll('[id^="unwatched-"]').forEach(function (span) {
      const uid   = span.id.slice(10);
      const count = byUser[uid] || 0;
      span.className   = 'req-count' + (count === 0 ? ' zero' : ' text-warning');
      span.textContent = count;
    });
  }

  function applyDetailFilters() {
    const q = document.getElementById('detailSearch').value.trim().toLowerCase();
    const filtered = allRequests.filter(function (r) {
      if (currentDetailFilter === 'watched' && !r.watched) return false;
      if (currentDetailFilter === 'unwatched' && (r.watched || !r.available)) return false;
      if (currentDetailFilter === 'available' && !r.available) return false;
      if (currentDetailFilter === 'unavailable' && r.available) return false;
      if (q && !r.title.toLowerCase().includes(q)) return false;
      return true;
    });

    renderGrid(filtered);
  }

  function setDetailFilter(filter) {
    currentDetailFilter = filter;
    document.querySelectorAll('.detail-filter-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.filter === filter);
    });
    applyDetailFilters();
  }

  function initDataTable() {
    if (dt) { dt.destroy(); dt = null; }
    dt = $('#usersTable').DataTable({
      paging:   false,
      info:     false,
      language: {
        search:      '',
        searchPlaceholder: 'Buscar...',
        zeroRecords: 'No hay resultados.',
        emptyTable:  'Sin datos',
      },
      order: [[4, 'desc']],
      columnDefs: [{ orderable: false, targets: [0] }],
    });
  }

  // -- Vista de detalle --

  function loadDetail(userId, userName, avatar, syncHash) {
    const shouldSyncHash = syncHash !== false;
    globalThis.sessionStorage.setItem(DETAIL_USER_KEY, String(userId));

    if (shouldSyncHash) {
      const targetHash = '#user-' + userId;
      if (globalThis.location.hash !== targetHash) {
        globalThis.location.hash = targetHash;
        return;
      }
    }

    const dv = document.getElementById('detailView');

    document.getElementById('tableCard').classList.add('d-none');
    document.getElementById('statsRow').classList.add('d-none');
    document.getElementById('mainView').classList.add('d-none');
    dv.classList.remove('d-none');

    const avatarEl = avatar
      ? '<img src="' + esc(avatar) + '" class="user-avatar me-2" alt="">'
      : '<span class="avatar-fallback me-2" style="background:' + colorFor(userName || '?') + '">' + ((userName || '?')[0] || '?').toUpperCase() + '</span>';

    document.getElementById('detailUserInfo').innerHTML =
      avatarEl + '<span class="fw-bold fs-5">' + esc(userName || ('Usuario #' + userId)) + '</span>';
    document.getElementById('detailYear').textContent      = currentYear;
    document.getElementById('detailTotal').textContent       = '--';
    document.getElementById('detailWatched').textContent     = '--';
    document.getElementById('detailUnwatched').textContent   = '--';
    document.getElementById('detailUnavailable').textContent = '--';
    document.getElementById('detailWatchRate').textContent = '--';
    document.getElementById('detailMovieRatio').textContent = '--';
    document.getElementById('detailTvRatio').textContent = '--';
    document.getElementById('detailGenres').textContent = '--';
    document.getElementById('detailWatchDelay').textContent = '--';
    document.getElementById('detailProfile').classList.add('d-none');
    document.getElementById('requestsGrid').innerHTML      = '';
    document.getElementById('detailControls').classList.add('d-none');
    document.getElementById('detailLoading').classList.remove('d-none');
    document.getElementById('detailSearch').value = '';
    currentDetailFilter = 'all';
    document.querySelectorAll('.detail-filter-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.filter === 'all');
    });
    allRequests = [];

    fetch('api/user?userId=' + userId)
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (data.error) throw new Error(data.error);
        const resolvedUser = data.user || null;
        if (!resolvedUser) {
          return;
        }

        const resolvedName = resolvedUser.displayName || ('Usuario #' + userId);
        const resolvedAvatar = resolvedUser.avatar || '';
        const resolvedAvatarEl = resolvedAvatar
          ? '<img src="' + esc(resolvedAvatar) + '" class="user-avatar me-2" alt="">'
          : '<span class="avatar-fallback me-2" style="background:' + colorFor(resolvedName) + '">' + ((resolvedName[0] || '?')).toUpperCase() + '</span>';
        document.getElementById('detailUserInfo').innerHTML =
          resolvedAvatarEl + '<span class="fw-bold fs-5">' + esc(resolvedName) + '</span>';
      })
      .catch(function () {
        // Si falla metadatos, mantenemos placeholder para no bloquear la vista.
      });

    fetch('api/user-requests?userId=' + userId + '&year=' + encodeURIComponent(currentYear))
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        if (data.error) throw new Error(data.error);
        renderDetail(data);
      })
      .catch(function (err) {
        document.getElementById('detailLoading').classList.add('d-none');
        document.getElementById('requestsGrid').innerHTML =
          '<div class="col-12"><div class="alert alert-danger">Error: ' + esc(err.message) + '</div></div>';
      });
  }

  function renderDetail(data) {
    document.getElementById('detailLoading').classList.add('d-none');

    allRequests = data.requests || [];
    const watched     = allRequests.filter(function (r) { return r.watched; }).length;
    const unwatched   = allRequests.filter(function (r) { return r.available && !r.watched; }).length;
    const unavailable = allRequests.filter(function (r) { return !r.available; }).length;
    const profile = data.profile || {};

    document.getElementById('detailTotal').textContent       = allRequests.length.toLocaleString('es-ES');
    document.getElementById('detailWatched').textContent     = watched.toLocaleString('es-ES');
    document.getElementById('detailUnwatched').textContent   = unwatched.toLocaleString('es-ES');
    document.getElementById('detailUnavailable').textContent = unavailable.toLocaleString('es-ES');
    document.getElementById('detailWatchRate').textContent = (profile.watchedPercentage ?? 0).toLocaleString('es-ES') + '%';
    document.getElementById('detailMovieRatio').textContent = (profile.movieCount ?? 0).toLocaleString('es-ES') + ' (' + (profile.moviePercentage ?? 0).toLocaleString('es-ES') + '%)';
    document.getElementById('detailTvRatio').textContent = (profile.tvCount ?? 0).toLocaleString('es-ES') + ' (' + (profile.tvPercentage ?? 0).toLocaleString('es-ES') + '%)';
    document.getElementById('detailGenres').textContent = (profile.topGenres || []).length > 0 ? profile.topGenres.join(' · ') : 'Sin datos';
    document.getElementById('detailWatchDelay').textContent = profile.averageDaysToWatch == null ? 'N/D' : profile.averageDaysToWatch.toLocaleString('es-ES') + ' d';

    if (allRequests.length > 0) {
      document.getElementById('detailControls').classList.remove('d-none');
    }

    document.getElementById('detailProfile').classList.remove('d-none');

    applyDetailFilters();
  }

  function renderGrid(reqs) {
    const grid = document.getElementById('requestsGrid');
    grid.innerHTML = '';

    grid.className = 'row g-3 view-' + currentView;

    if (reqs.length === 0) {
      grid.innerHTML = '<div class="col-12 text-muted">No hay solicitudes para este año.</div>';
      return;
    }

    if (currentView === 'table') {
      renderTableView(grid, reqs);
      return;
    }

    const isList = currentView === 'list';

    reqs.forEach(function (r) {
      const poster = r.posterPath
        ? 'https://image.tmdb.org/t/p/w185' + r.posterPath
        : null;
      const requestedDateHtml = '<div class="request-date">' + formatRequestDate(r.requestedAt) + '</div>';

      const iconName = r.mediaType === 'tv' ? 'tv' : 'film';
      let posterHtml;
      if (poster) {
        posterHtml = '<img src="' + esc(poster) + '" class="request-poster" alt="" loading="lazy">';
      } else {
        posterHtml = '<div class="request-poster-placeholder d-flex align-items-center justify-content-center">'
          + '<i class="fas fa-' + iconName + ' fa-2x"></i></div>';
      }

      const watchBadge = r.watched
        ? '<span class="badge bg-success position-absolute top-0 end-0 m-1"><i class="fas fa-check"></i></span>'
        : '';

      const unavailableBadge = !r.available
        ? '<span class="badge bg-secondary position-absolute top-0 start-0 m-1" title="No disponible en Plex todav&iacute;a"><i class="fas fa-hourglass-half"></i></span>'
        : '';

      const typeBadgeHtml = r.mediaType === 'tv'
        ? '<span class="badge bg-info text-dark">Serie</span>'
        : '<span class="badge bg-primary">Pel&iacute;cula</span>';

      const status = watchStatus(r);
      const watchStatusIcon = r.watched
        ? '<span class="watch-status-icon text-success"><i class="fas fa-check-circle"></i></span>'
        : (!r.available ? '<span class="watch-status-icon text-secondary"><i class="fas fa-hourglass-half"></i></span>' : '');
      const watchStatusLabel = '<span class="watch-status-label text-' + status.css + '">' + status.text + '</span>';

      let cardHtml;
      if (isList) {
        cardHtml =
          '<div class="request-card' + (r.watched ? ' request-card--watched' : '') + '">' +
            '<div class="request-poster-wrap position-relative">' + posterHtml + '</div>' +
            '<div class="request-card-body">' +
              '<div class="request-title" title="' + esc(r.title) + '">' + esc(r.title) + '</div>' +
              '<div class="request-list-meta">' +
                '<div class="request-list-meta-col request-list-meta-col--type">' + typeBadgeHtml + '</div>' +
                '<div class="request-list-meta-col request-list-meta-col--status">' + watchStatusIcon + watchStatusLabel + '</div>' +
                '<div class="request-list-meta-col request-list-meta-col--date">' + requestedDateHtml + '</div>' +
              '</div>' +
            '</div>' +
          '</div>';
      } else {
        cardHtml =
          '<div class="request-card' + (r.watched ? ' request-card--watched' : '') + '">' +
            '<div class="request-poster-wrap position-relative">' +
              posterHtml +
              watchBadge +
              unavailableBadge +
            '</div>' +
            '<div class="request-card-body">' +
              '<div class="request-title" title="' + esc(r.title) + '">' + esc(r.title) + '</div>' +
              '<div class="request-card-meta mt-1">' + typeBadgeHtml + requestedDateHtml + '</div>' +
            '</div>' +
          '</div>';
      }

      grid.insertAdjacentHTML('beforeend',
        '<div class="req-item">' + cardHtml + '</div>'
      );
    });
  }

  function renderTableView(grid, reqs) {
    const rows = reqs.map(function (r) {
      const typeLabel = r.mediaType === 'tv'
        ? '<span class="badge bg-info text-dark">Serie</span>'
        : '<span class="badge bg-primary">Pel&iacute;cula</span>';
      const status = watchStatus(r);
      const statusLabel = '<span class="text-' + status.css + ' fw-semibold">' + status.text + '</span>';

      return ''
        + '<div class="request-table-row' + (r.watched ? ' request-table-row--watched' : '') + '">'
        +   '<div class="request-table-col request-table-col--title" title="' + esc(r.title) + '">' + esc(r.title) + '</div>'
        +   '<div class="request-table-col request-table-col--type">' + typeLabel + '</div>'
        +   '<div class="request-table-col request-table-col--status">' + statusLabel + '</div>'
        +   '<div class="request-table-col request-table-col--date">' + formatRequestDate(r.requestedAt) + '</div>'
        + '</div>';
    }).join('');

    grid.innerHTML = ''
      + '<div class="request-table">'
      +   '<div class="request-table-head">'
      +     '<div class="request-table-col request-table-col--title">T&iacute;tulo</div>'
      +     '<div class="request-table-col request-table-col--type">Tipo</div>'
      +     '<div class="request-table-col request-table-col--status">Estado</div>'
      +     '<div class="request-table-col request-table-col--date">Solicitud</div>'
      +   '</div>'
      +   rows
      + '</div>';
  }

  function filterGrid(query) {
    applyDetailFilters();
  }

  function setView(view) {
    currentView = view;
    document.cookie = 'plexstats_view=' + view + '; path=/; max-age=31536000; samesite=Lax';
    document.querySelectorAll('.view-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    const q = document.getElementById('detailSearch').value;
    filterGrid(q);
  }

  // -- Init --

  document.addEventListener('DOMContentLoaded', function () {
    const sel = document.getElementById('yearSelect');
    const refreshBtn = document.getElementById('refreshCacheBtn');

    load(sel.value);
    sel.addEventListener('change', function () { load(sel.value); });
    refreshBtn.addEventListener('click', refreshCache);
    updateRefreshButton(globalThis.CACHE_REFRESH_LOCKED_UNTIL ?? 0);

    document.getElementById('usersTableBody').addEventListener('click', function (e) {
      const tr = e.target.closest('tr');
      if (!tr) return;
      const userId = tr.dataset.userId;
      if (!userId) return;

      const numericUserId = Number.parseInt(userId, 10);
      if (!Number.isInteger(numericUserId)) return;

      const user = usersCache.find(function (u) { return u.id === numericUserId; });
      if (user) {
        loadDetail(user.id, user.displayName, user.avatar);
      }
    });

    document.getElementById('detailBack').addEventListener('click', function () {
      globalThis.sessionStorage.removeItem(DETAIL_USER_KEY);

      if (detailUserIdFromHash() !== null) {
        history.replaceState(null, '', globalThis.location.pathname + globalThis.location.search);
      }

      if (usersCache.length === 0) {
        load(currentYear);
        return;
      }

      document.getElementById('detailView').classList.add('d-none');
      showMainView();
      ensureMainStatsLoaded();
    });

    globalThis.addEventListener('hashchange', function () {
      const hashUserId = detailUserIdFromHash();
      if (hashUserId !== null) {
        if (usersCache.length > 0 && openDetailFromUserId(hashUserId)) {
          return;
        }

        loadDetail(hashUserId, '', '', false);
        return;
      }

      globalThis.sessionStorage.removeItem(DETAIL_USER_KEY);
      if (usersCache.length === 0) {
        load(currentYear);
        return;
      }
      document.getElementById('detailView').classList.add('d-none');
      showMainView();
      ensureMainStatsLoaded();
    });

    document.querySelectorAll('.view-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.view === currentView);
      btn.addEventListener('click', function () { setView(btn.dataset.view); });
    });

    document.querySelectorAll('.detail-filter-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { setDetailFilter(btn.dataset.filter); });
    });

    document.getElementById('detailSearch').addEventListener('input', function () {
      filterGrid(this.value);
    });
  });

}());