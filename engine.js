/* Lane Cooldown Trainer V2: engine
   Data Dragon, cooldown math, search, SRS, personal history/order, auto key spells,
   custom pins/notes, sticky unlocks, backup, V1 -> V2 migration. */
(function () {
  'use strict';
  var LCT = (window.LCT = window.LCT || {});
  LCT.APP_VERSION = '2.0';
  var PFX = 'lct:';
  var DDRAGON = 'https://ddragon.leagueoflegends.com';
  var DAY = 86400000;

  LCT.esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  LCT.ROLES = [
    { id: 'MIDDLE', label: 'Mid' },
    { id: 'TOP', label: 'Top' },
    { id: 'JUNGLE', label: 'Jungle' },
    { id: 'BOTTOM', label: 'ADC' },
    { id: 'UTILITY', label: 'Support' }
  ];
  LCT.roleLabel = function (id) {
    var r = LCT.ROLES.filter(function (x) { return x.id === id; })[0];
    return r ? r.label : id;
  };

  /* ---------------- Store ---------------- */
  var Store = (LCT.Store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(PFX + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(PFX + k, JSON.stringify(v)); return true; } catch (e) { return false; }
    },
    del: function (k) { try { localStorage.removeItem(PFX + k); } catch (e) {} },
    clearPrefix: function (p) {
      try {
        var del = [];
        for (var i = 0; i < localStorage.length; i++) {
          var key = localStorage.key(i);
          if (key && key.indexOf(PFX + p) === 0) del.push(key);
        }
        del.forEach(function (k) { localStorage.removeItem(k); });
      } catch (e) {}
    }
  });

  var DEFAULT_SETTINGS = { full: false };
  LCT.settings = {
    get: function () { return Object.assign({}, DEFAULT_SETTINGS, Store.get('settings', {})); },
    set: function (patch) { Store.set('settings', Object.assign(LCT.settings.get(), patch)); }
  };

  /* ---------------- Data Dragon ---------------- */
  var DD = (LCT.DD = { ver: null, list: [], byId: {}, offline: false, _c: {} });
  function stripHtml(s) { return String(s || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); }

  DD.init = async function () {
    var ver = null;
    try {
      var r = await fetch(DDRAGON + '/api/versions.json');
      if (!r.ok) throw new Error('versions ' + r.status);
      ver = (await r.json())[0];
    } catch (e) {
      ver = Store.get('ver', null);
      DD.offline = true;
    }
    if (!ver) throw new Error('Could not reach Riot Data Dragon and nothing is cached yet. Check your connection and retry.');
    var old = Store.get('ver', null);
    if (old && old !== ver) { Store.clearPrefix('c2:'); Store.clearPrefix('list:'); }
    DD.ver = ver;
    Store.set('ver', ver);
    var list = Store.get('list:' + ver, null);
    if (!list) {
      var r2 = await fetch(DDRAGON + '/cdn/' + ver + '/data/en_US/champion.json');
      if (!r2.ok) throw new Error('champion list ' + r2.status);
      var j = await r2.json();
      list = Object.keys(j.data).map(function (k) { return { id: j.data[k].id, name: j.data[k].name, tags: j.data[k].tags }; });
      Store.set('list:' + ver, list);
    }
    DD.list = list;
    DD.byId = {};
    list.forEach(function (c) { DD.byId[c.id] = c; });
    return ver;
  };

  DD.champImg = function (id) { return DDRAGON + '/cdn/' + DD.ver + '/img/champion/' + id + '.png'; };
  DD.spellImg = function (file) { return DDRAGON + '/cdn/' + DD.ver + '/img/spell/' + file; };
  DD.cacheKey = function (id) { return 'c2:' + DD.ver + ':' + id; };
  DD.cached = function (id) { return Store.get(DD.cacheKey(id), null); };

  DD.champ = function (id) {
    if (DD._c[id]) return DD._c[id];
    var cached = DD.cached(id);
    if (cached) { DD._c[id] = Promise.resolve(cached); return DD._c[id]; }
    DD._c[id] = fetch(DDRAGON + '/cdn/' + DD.ver + '/data/en_US/champion/' + id + '.json')
      .then(function (r) { if (!r.ok) throw new Error(id + ' ' + r.status); return r.json(); })
      .then(function (j) {
        var c = j.data[id];
        var out = {
          id: c.id, name: c.name,
          spells: c.spells.map(function (s, i) {
            return { slot: 'QWER'.charAt(i), name: s.name, icon: s.image.full, cd: s.cooldown, desc: stripHtml(s.description).slice(0, 400) };
          })
        };
        Store.set(DD.cacheKey(id), out);
        return out;
      })
      .catch(function (e) { delete DD._c[id]; throw e; });
    return DD._c[id];
  };

  /* ---------------- Custom pins / notes / max order ---------------- */
  var Custom = (LCT.Custom = {
    all: function () { return Store.get('custom', {}); },
    get: function (id) { return Custom.all()[id] || {}; },
    set: function (id, patch) {
      var a = Custom.all(), c = Object.assign({}, a[id] || {}, patch);
      Object.keys(c).forEach(function (k) {
        var v = c[k];
        if (v == null || v === '' || (Array.isArray(v) && !v.length)) delete c[k];
      });
      if (Object.keys(c).length) a[id] = c; else delete a[id];
      Store.set('custom', a);
    },
    reset: function (id) { var a = Custom.all(); delete a[id]; Store.set('custom', a); }
  });

  /* ---------------- Kit (Data Dragon + rules + seed + your pins) ---------------- */
  var CC_RE = /\b(stun\w*|root\w*|snare\w*|knock\w*|airborne|charm\w*|taunt\w*|fear\w*|sleep\w*|suppress\w*|silenc\w*|polymorph\w*|pull\w*|grounded|immobiliz\w*|imprison\w*)\b/i;
  var DEF_RE = /\b(shield\w*|protect\w*|barrier|spell shield)\b/i; // defensive spells that merely mention CC
  var MOB_RE = /\b(dash\w*|blink\w*|leap\w*|untargetable|teleport\w*)\b/i;
  var AUTO_TIPS = {
    danger: 'Crowd control. Once it is on cooldown you have a window to trade.',
    escape: 'Their escape. While it is down they are easy to punish or gank.',
    punish: 'Their longest basic cooldown. Trade hard while it is down.',
    ult: 'Their ultimate. Long cooldown: track it, it decides all-ins.'
  };
  LCT.ORDERS = ['QWE', 'QEW', 'WQE', 'WEQ', 'EQW', 'EWQ'];

  var Kit = (LCT.Kit = {
    def: function (id) { return (window.LCT_CHAMPS || {})[id] || null; },
    autoKeys: function (spells) {
      var basics = spells.slice(0, 3).filter(function (s) { return s.cd && s.cd[0] > 0; });
      function longest(arr) { return arr.slice().sort(function (a, b) { return b.cd[0] - a.cd[0]; })[0]; }
      var cc = basics.filter(function (s) { return CC_RE.test(s.desc || '') && !DEF_RE.test(s.desc || ''); });
      var mob = basics.filter(function (s) { return MOB_RE.test(s.desc || ''); });
      var pick = null, tag = null;
      if (cc.length) { pick = longest(cc); tag = 'danger'; }
      else if (mob.length) { pick = longest(mob); tag = 'escape'; }
      else if (basics.length) { pick = longest(basics); tag = 'punish'; }
      var keys = [];
      if (pick) keys.push({ slot: pick.slot, tag: tag, tip: AUTO_TIPS[tag], auto: true });
      keys.push({ slot: 'R', tag: 'danger', tip: AUTO_TIPS.ult, auto: true });
      return keys;
    },
    defaultOrder: function (id) { var cur = Kit.def(id); return (cur && cur.maxOrder) || 'QEW'; },
    orderFor: function (id) { return Custom.get(id).order || Kit.defaultOrder(id); },
    // Resolve key spells from (pins > seed > rules) given full spell list
    resolveKeys: function (id, spells) {
      var cu = Custom.get(id), cur = Kit.def(id), auto = Kit.autoKeys(spells);
      var seed = cur ? cur.keys.map(function (k) { return { slot: k.slot, tag: k.tag, tip: k.tip, auto: false }; }) : null;
      if (cu.keys && cu.keys.length) {
        var src = (seed || []).concat(auto);
        return cu.keys.map(function (slot) {
          var s = src.filter(function (k) { return k.slot === slot; })[0];
          return { slot: slot, tag: s ? s.tag : (slot === 'R' ? 'danger' : 'punish'), tip: s ? s.tip : '', auto: s ? s.auto : false, pinned: true };
        });
      }
      return seed || auto;
    },
    get: async function (id) {
      var d = await DD.champ(id);
      var cur = Kit.def(id), cu = Custom.get(id);
      var spells = d.spells.map(function (s) {
        var ov = cur && cur.overrides && cur.overrides[s.slot];
        return { slot: s.slot, name: s.name, icon: s.icon, cd: ov || s.cd, desc: s.desc };
      });
      return {
        id: id, name: d.name, order: Kit.orderFor(id), orderCustom: !!cu.order, curated: !!cur,
        note: cu.note || '', pinned: !!(cu.keys && cu.keys.length),
        spells: spells, keys: Kit.resolveKeys(id, spells), notes: cur ? cur.notes : ''
      };
    },
    // Synchronous key slots (for tier stats). Uses cached Data Dragon data when needed.
    keySlotsSync: function (id) {
      var cu = Custom.get(id), cur = Kit.def(id), slots;
      if (cu.keys && cu.keys.length) slots = cu.keys.slice();
      else if (cur) slots = cur.keys.map(function (k) { return k.slot; });
      else {
        var c = DD.ver ? DD.cached(id) : null;
        slots = c ? Kit.autoKeys(c.spells).map(function (k) { return k.slot; }) : [];
      }
      return slots;
    }
  });

  /* ---------------- Cooldown math ---------------- */
  var SEQ = ['P', 'S', 'T', 'P', 'P', 'R', 'P', 'S', 'P', 'S', 'R', 'S', 'S', 'T', 'T', 'R', 'T', 'T'];
  LCT.Cooldowns = {
    SEQ: SEQ,
    ranksAtLevel: function (level, order) {
      var map = { P: order.charAt(0), S: order.charAt(1), T: order.charAt(2), R: 'R' };
      var r = { Q: 0, W: 0, E: 0, R: 0 };
      for (var i = 0; i < Math.min(18, Math.max(0, level)); i++) r[map[SEQ[i]]]++;
      return r;
    },
    effective: function (base, ah) { return base * 100 / (100 + ah); },
    at: function (cdArr, rank, ah) {
      if (!cdArr || !cdArr.length) return null;
      var idx = Math.min(Math.max(rank, 1), cdArr.length) - 1;
      var b = cdArr[idx];
      if (!b) return null;
      return LCT.Cooldowns.effective(b, ah || 0);
    },
    fmt: function (v) {
      if (v == null) return '\u2014';
      return (Math.round(v * 10) / 10).toString() + 's';
    },
    firstLevel: function (slot, order) {
      var map = { P: order.charAt(0), S: order.charAt(1), T: order.charAt(2), R: 'R' };
      for (var i = 0; i < 18; i++) if (map[SEQ[i]] === slot) return i + 1;
      return 1;
    }
  };

  /* ---------------- Search ---------------- */
  var ALIASES = {
    tf: 'TwistedFate', mf: 'MissFortune', lb: 'Leblanc', j4: 'JarvanIV', asol: 'AurelionSol', kass: 'Kassadin',
    ww: 'Warwick', mundo: 'DrMundo', tk: 'TahmKench', cass: 'Cassiopeia', malz: 'Malzahar', morg: 'Morgana',
    kha: 'Khazix', heca: 'Hecarim', blitz: 'Blitzcrank', naut: 'Nautilus', kata: 'Katarina', yas: 'Yasuo',
    ez: 'Ezreal', cait: 'Caitlyn', sej: 'Sejuani', gp: 'Gangplank', trynd: 'Tryndamere', voli: 'Volibear',
    wukong: 'MonkeyKing', ksante: 'KSante', k6: 'Khazix', lee: 'LeeSin', xin: 'XinZhao',
    kog: 'KogMaw', reksai: 'RekSai', nunu: 'Nunu', velkoz: 'Velkoz', chogath: 'Chogath', belveth: 'Belveth'
  };
  var Search = (LCT.Search = {
    norm: function (s) { return String(s).toLowerCase().replace(/[^a-z0-9]/g, ''); },
    aliasesFor: function (id) {
      var out = [];
      for (var a in ALIASES) if (ALIASES[a] === id) out.push(a);
      var cur = Kit.def(id);
      if (cur) out = out.concat(cur.aliases || []);
      return out;
    },
    score: function (q, item) {
      var n = Search.norm(item.name), id = Search.norm(item.id), best = 0, i;
      if (!q) return 1;
      for (i = 0; i < item.aliases.length; i++) if (item.aliases[i] === q) best = Math.max(best, 100);
      if (n === q || id === q) best = Math.max(best, 95);
      if (n.indexOf(q) === 0 || id.indexOf(q) === 0) best = Math.max(best, 80);
      for (i = 0; i < item.aliases.length; i++) if (item.aliases[i].indexOf(q) === 0) best = Math.max(best, 70);
      var words = item.name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      if (words.length > 1) {
        var ini = words.map(function (w) { return w.charAt(0); }).join('');
        if (ini.indexOf(q) === 0) best = Math.max(best, 60);
        if (words.some(function (w) { return w.indexOf(q) === 0; })) best = Math.max(best, 65);
      }
      if (n.indexOf(q) > 0) best = Math.max(best, 40);
      if (!best) {
        var p = 0;
        for (i = 0; i < n.length && p < q.length; i++) if (n.charAt(i) === q.charAt(p)) p++;
        if (p === q.length) best = 20;
      }
      return best;
    },
    items: function () {
      return DD.list.map(function (c) { return { id: c.id, name: c.name, aliases: Search.aliasesFor(c.id) }; });
    },
    query: function (raw, boostIds, limit) {
      var q = Search.norm(raw || '');
      var boost = boostIds || [];
      var scored = [];
      Search.items().forEach(function (it) {
        var s = Search.score(q, it);
        if (s > 0) {
          var bi = boost.indexOf(it.id);
          scored.push({ item: it, s: s, b: bi < 0 ? 999 : bi });
        }
      });
      scored.sort(function (a, b) { return b.s - a.s || a.b - b.b || a.item.name.localeCompare(b.item.name); });
      return scored.slice(0, limit || 8).map(function (x) { return x.item; });
    },
    best: function (raw) {
      var q = Search.norm(raw || ''), top = null;
      if (!q) return null;
      Search.items().forEach(function (it) {
        var s = Search.score(q, it);
        if (!top || s > top.s) top = { item: it, s: s };
      });
      return top;
    }
  });

  /* ---------------- Spaced repetition (Leitner, 5 boxes) ---------------- */
  var INTERVAL_DAYS = [0, 0, 1, 3, 7, 14];
  var SRS = (LCT.SRS = {
    all: function () { return Store.get('srs', {}); },
    get: function (id) { var s = SRS.all()[id]; return s || { box: 0, due: 0, seen: 0, miss: 0 }; },
    nextBox: function (box, rating) {
      if (rating === 'again') return 1;
      if (rating === 'good') return Math.min(5, Math.max(box, 1) + 1);
      return Math.min(5, Math.max(box, 1) + 2);
    },
    rate: function (id, rating, now) {
      var all = SRS.all();
      var c = all[id] || { box: 0, due: 0, seen: 0, miss: 0 };
      c.box = SRS.nextBox(c.box, rating);
      c.seen++;
      if (rating === 'again') c.miss++;
      c.due = (now || Date.now()) + INTERVAL_DAYS[c.box] * DAY;
      all[id] = c;
      Store.set('srs', all);
      return c;
    },
    mastered: function (id) { return SRS.get(id).box >= 3; },
    queue: function (ids, n, now) {
      var t = now || Date.now();
      var all = SRS.all();
      var arr = ids.map(function (id) {
        var c = all[id] || { box: 0, due: 0 };
        return { id: id, due: c.due <= t, box: c.box, r: Math.random() };
      });
      arr.sort(function (a, b) {
        if (a.due !== b.due) return a.due ? -1 : 1;
        return a.box - b.box || a.r - b.r;
      });
      return arr.slice(0, n || arr.length).map(function (x) { return x.id; });
    },
    reset: function () { Store.del('srs'); }
  });

  /* ---------------- Opponent history (time-decayed, per role) ---------------- */
  var HALF_LIFE = 21 * DAY, DEDUPE = 10 * 60000;
  var History = (LCT.History = {
    HALF_LIFE: HALF_LIFE,
    all: function () { return Store.get('history', {}); },
    score: function (e, now) { return e.s * Math.pow(0.5, ((now || Date.now()) - e.t) / HALF_LIFE); },
    record: function (role, id, now) {
      now = now || Date.now();
      var all = History.all(), r = all[role] || (all[role] = {}), e = r[id];
      if (e && now - e.t < DEDUPE) return false;
      r[id] = { s: (e ? History.score(e, now) : 0) + 1, t: now, n: (e ? e.n || 0 : 0) + 1 };
      Store.set('history', all);
      return true;
    },
    role: function (role, now) {
      var r = History.all()[role] || {};
      return Object.keys(r).map(function (id) { return { id: id, score: History.score(r[id], now), n: r[id].n || 1 }; })
        .sort(function (a, b) { return b.score - a.score; });
    },
    count: function (role, days, now) {
      now = now || Date.now();
      var r = History.all()[role] || {};
      return Object.keys(r).filter(function (id) { return now - r[id].t <= days * DAY; }).length;
    },
    clear: function () { Store.del('history'); }
  });

  /* ---------------- Personal ordering ---------------- */
  var Order = (LCT.Order = {
    starter: function (role) { return ((window.LCT_STARTER || {})[role] || []).slice(); },
    imported: function (role) { return (Store.get('import', {})[role] || []).slice(); },
    setImport: function (role, ids) { var a = Store.get('import', {}); if (ids && ids.length) a[role] = ids; else delete a[role]; Store.set('import', a); },
    hasHistory: function (role) { return Object.keys(History.all()[role] || {}).length > 0; },
    scores: function (role, now) {
      now = now || Date.now();
      var sc = {}, valid = function (id) { return !DD.list.length || !!DD.byId[id]; };
      function add(id, v) { if (valid(id)) sc[id] = (sc[id] || 0) + v; }
      var h = History.all()[role] || {};
      Object.keys(h).forEach(function (id) { add(id, History.score(h[id], now)); });
      var imp = Order.imported(role);
      imp.forEach(function (id, i) { add(id, imp.length > 1 ? 3 - 2 * i / (imp.length - 1) : 3); });
      var st = Order.starter(role);
      st.forEach(function (id, i) { add(id, 0.3 - 0.25 * i / Math.max(1, st.length - 1)); });
      // misses only boost champions already in this role's pool
      var miss = {}, srs = SRS.all();
      Object.keys(srs).forEach(function (k) { var c = k.split(':')[0]; miss[c] = (miss[c] || 0) + (srs[k].miss || 0); });
      Object.keys(sc).forEach(function (id) { if (miss[id]) sc[id] += 0.5 * Math.min(miss[id], 6); });
      return sc;
    },
    list: function (role, now) {
      var sc = Order.scores(role, now);
      return Object.keys(sc).filter(function (id) { return sc[id] > 0; })
        .sort(function (a, b) { return sc[b] - sc[a] || a.localeCompare(b); });
    }
  });

  /* ---------------- Mastery tiers (sticky unlocks) ---------------- */
  var Mastery = (LCT.Mastery = {
    TIER: 5,
    THRESHOLD: 0.8,
    pool: function (role) { return Order.list(role); },
    chunk: function (p) { var out = []; for (var i = 0; i < p.length; i += Mastery.TIER) out.push(p.slice(i, i + Mastery.TIER)); return out; },
    tiers: function (role) { return Mastery.chunk(Mastery.pool(role)); },
    slots: function (champId, full) {
      if (full) return ['Q', 'W', 'E', 'R'];
      var s = Kit.keySlotsSync(champId).slice();
      if (s.indexOf('R') < 0) s.push('R');
      return s.sort(function (a, b) { return 'QWER'.indexOf(a) - 'QWER'.indexOf(b); });
    },
    cardIds: function (champId, full) {
      return Mastery.slots(champId, full).map(function (s) { return champId + ':' + s; });
    },
    tierStats: function (tierIds, full) {
      var ids = [];
      tierIds.forEach(function (c) { ids = ids.concat(Mastery.cardIds(c, full)); });
      var done = ids.filter(function (id) { return SRS.mastered(id); }).length;
      return { total: ids.length, mastered: done, pct: ids.length ? done / ids.length : 0 };
    },
    unlockedCount: function (role, full) {
      var t = Mastery.tiers(role);
      if (!t.length) return 0;
      var u = Store.get('unlocked', {}), stored = u[role] || 1, cur = Math.max(1, Math.min(stored, t.length));
      while (cur < t.length && Mastery.tierStats(t[cur - 1], full).pct >= Mastery.THRESHOLD) cur++;
      if (cur > stored) { u[role] = cur; Store.set('unlocked', u); }
      return Math.min(Math.max(cur, stored), t.length);
    }
  });

  /* ---------------- Import list (paste a spreadsheet column) ---------------- */
  LCT.Importer = {
    parse: function (text) {
      var parts = String(text || '').split(/[\n\r\t,;]+/).map(function (s) { return s.trim(); }).filter(Boolean);
      var matched = [], missing = [];
      parts.forEach(function (p) {
        var b = Search.best(p);
        if (b && b.s >= 60) { if (matched.indexOf(b.item.id) < 0) matched.push(b.item.id); }
        else if (missing.indexOf(p) < 0) missing.push(p);
      });
      return { matched: matched, missing: missing };
    }
  };

  /* ---------------- Backup ---------------- */
  var BACKUP_KEYS = ['settings', 'srs', 'stats', 'history', 'custom', 'unlocked', 'import', 'scout', 'train', 'quizmode', 'quizmixed', 'schema'];
  LCT.Backup = {
    KEYS: BACKUP_KEYS,
    export: function () {
      var data = {};
      BACKUP_KEYS.forEach(function (k) { var v = Store.get(k, undefined); if (v !== undefined) data[k] = v; });
      return { app: 'lct', v: 2, date: new Date().toISOString(), data: data };
    },
    import: function (obj) {
      if (!obj || obj.app !== 'lct' || !obj.data || typeof obj.data !== 'object') throw new Error('This is not a Lane Cooldown Trainer backup file.');
      BACKUP_KEYS.forEach(function (k) { Store.del(k); });
      Object.keys(obj.data).forEach(function (k) { if (BACKUP_KEYS.indexOf(k) >= 0) Store.set(k, obj.data[k]); });
    },
    download: function () {
      var blob = new Blob([JSON.stringify(LCT.Backup.export(), null, 1)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'lane-cooldowns-backup-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    }
  };

  /* ---------------- V1 -> V2 migration (runs once) ---------------- */
  LCT.Migrate = {
    run: function () {
      if ((Store.get('schema', 1) || 1) >= 2) return false;
      // 1) keep V1 tier unlocks: compute them with the starter order (= V1 "All ranks" order) before history exists
      var u = Store.get('unlocked', {}), full = !!LCT.settings.get().full;
      LCT.ROLES.forEach(function (r) {
        var t = Mastery.chunk(Order.starter(r.id)), cur = 1;
        while (cur < t.length && Mastery.tierStats(t[cur - 1], full).pct >= Mastery.THRESHOLD) cur++;
        u[r.id] = Math.max(u[r.id] || 1, cur);
      });
      Store.set('unlocked', u);
      // 2) seed history from V1's last Scout selections
      var sel = (Store.get('scout', {}) || {}).sel || {};
      Object.keys(sel).forEach(function (role) { if (sel[role]) History.record(role, sel[role]); });
      // 3) drop V1-only settings and old cache format
      var s = Store.get('settings', {}); delete s.bracket; delete s.server; Store.set('settings', s);
      Store.clearPrefix('c:');
      Store.set('schema', 2);
      return true;
    }
  };
})();
