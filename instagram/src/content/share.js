/* Quick Share popover: compact DM share menu beside a post or in the lightbox, with pinned
   people/groups, recent & search recipients (PolarisShareSheetV3 GraphQL), quick 1-click send,
   and multi-select with optional note (IGDirectMediaShareMutation / IGDirectReelShareMutation /
   IGDirectTextSendMutation). */
(() => {
  const h = IGB.h;

  const DOC = {
    nullState: '36651079954537487',
    search: '27644281435195796',
    mediaShare: '29164221929874709',
    reelShare: '28509600205408270',
    textSend: '28737274835943013'
  };

  const rKey = r => `${r.type}:${r.id}`;
  const otid = () => ((BigInt(Date.now()) << 22n) | BigInt(Math.floor(Math.random() * 0x400000))).toString();

  function normRecipient(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (raw.__typename === 'ShareSheetThread' || raw.thread_id || raw.thread) {
      const t = raw.thread || raw;
      const id = String(t.thread_id || t.share_sheet_item_id || '');
      if (!id) return null;
      const avatar = t.thread_image_url || t.users?.find(u => u?.profile_pic_url)?.profile_pic_url || '';
      return { type: 'thread', id, name: t.thread_title || 'Group chat', sub: 'Group', avatar };
    }
    const u = raw.user || raw;
    const id = String(u.pk || u.id || u.share_sheet_item_id || '');
    if (!id) return null;
    const username = u.username || '';
    const name = u.full_name || username || id;
    return { type: 'user', id, name, sub: username ? '@' + username : '', avatar: u.profile_pic_url || '' };
  }

  let recentCache = null, recentAt = 0;
  async function fetchRecent() {
    if (recentCache && Date.now() - recentAt < 60000) return recentCache;
    const j = await IGB.postGraphQL('PolarisShareSheetV3NullStateQuery', DOC.nullState, {
      input: { count_per_page: 20, is_private_share: false, views: ['RESHARE_SHARE_SHEET'] }
    });
    const list = (j?.data?.get_paginated_share_sheet_ranked_items?.ranked_items || []).map(normRecipient).filter(Boolean);
    recentCache = list;
    recentAt = Date.now();
    return list;
  }

  async function searchRecipients(q) {
    const j = await IGB.postGraphQL('PolarisShareSheetV3SearchResultsListQuery', DOC.search, { search_text: q });
    return (j?.data?.xfb_combinedIGSearchQuery?.search_messenger_contact_v2 || []).map(normRecipient).filter(Boolean);
  }

  async function sendToOne(mediaId, isReel, recipient, note) {
    const isThread = recipient.type === 'thread';
    const id1 = otid();
    if (isReel) {
      await IGB.postGraphQL('IGDirectReelShareMutation', DOC.reelShare, {
        clip_share_params: {
          inventory_source: null,
          send_attribution: 'igd_web_share_sheet:reel',
          social_context_share_type: null,
          text: null,
          tracking_token: null
        },
        data: {
          forwarded_from_thread_id: null,
          is_forwarded_from_own_message: null,
          offline_threading_id: id1,
          recipient_users: isThread ? null : JSON.stringify([recipient.id]),
          thread_id: isThread ? recipient.id : null
        },
        ig_media_igid: mediaId,
        otid: id1
      });
    } else {
      await IGB.postGraphQL('IGDirectMediaShareMutation', DOC.mediaShare, {
        data: { media_id: mediaId },
        send_data: {
          forwarded_from_thread_id: null,
          is_forwarded_from_own_message: null,
          offline_threading_id: id1,
          recipient_users: isThread ? null : JSON.stringify([recipient.id]),
          thread_id: isThread ? recipient.id : null
        }
      });
    }
    const clean = (note || '').trim();
    if (clean) {
      await IGB.postGraphQL('IGDirectTextSendMutation', DOC.textSend, {
        commands: null,
        forwarded_from_thread_id: null,
        ig_thread_igid: isThread ? recipient.id : null,
        is_forwarded_from_own_message: null,
        mentioned_user_ids: null,
        mentions: null,
        offline_threading_id: otid(),
        recipient_igids: isThread ? null : [recipient.id],
        replied_to_item_id: null,
        reply_to_message_id: null,
        send_attribution: 'igd_web_share_sheet:comment',
        text: { sensitive_string_value: clean }
      });
    }
  }

  // ---------- pinned storage ----------
  function getPinned() {
    const arr = IGB.settings.pinnedShareRecipients;
    return Array.isArray(arr) ? arr.filter(r => r && r.id && r.type) : [];
  }
  async function togglePin(r) {
    const k = rKey(r);
    const cur = getPinned();
    const exists = cur.some(x => rKey(x) === k);
    const next = exists
      ? cur.filter(x => rKey(x) !== k)
      : [{ type: r.type, id: r.id, name: r.name, sub: r.sub, avatar: r.avatar }, ...cur];
    IGB.settings.pinnedShareRecipients = next;
    await IGB.saveSetting('pinnedShareRecipients', next);
    return !exists;
  }

  // ---------- popover UI ----------
  let pop = null, popAnchor = null, searchT = 0;

  function closePop() {
    if (!pop) return;
    clearTimeout(searchT);
    pop.remove();
    pop = null;
    popAnchor = null;
    removeEventListener('pointerdown', onOutside, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', positionPop);
  }
  IGB.shareOpen = () => !!pop;
  IGB.closeQuickShare = closePop;

  function onOutside(e) {
    if (!pop) return;
    if (pop.contains(e.target) || (popAnchor && popAnchor.contains(e.target))) return;
    closePop();
  }
  function onKey(e) {
    if (!pop) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      closePop();
    }
  }

  function positionPop() {
    if (!pop || !popAnchor) return;
    const ar = popAnchor.getBoundingClientRect();
    const pw = pop.offsetWidth || 300;
    const ph = pop.offsetHeight || 380;
    const pad = 8;
    let x = ar.right + pad;
    if (x + pw > innerWidth - pad) x = ar.left - pw - pad;
    if (x < pad) x = Math.max(pad, innerWidth - pw - pad);
    let y = ar.top;
    if (y + ph > innerHeight - pad) y = innerHeight - ph - pad;
    if (y < pad) y = pad;
    pop.style.left = Math.round(x) + 'px';
    pop.style.top = Math.round(y) + 'px';
  }

  function avatarEl(r) {
    if (r.avatar) {
      return h('img', { class: 'igb-share-av', src: r.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    }
    const letter = (r.name || r.sub || '?').replace(/^@/, '').charAt(0).toUpperCase() || '?';
    return h('span', { class: 'igb-share-av igb-share-av-fb', 'aria-hidden': 'true' }, letter);
  }

  IGB.openQuickShare = function (anchorEl, post) {
    if (pop && popAnchor === anchorEl) { closePop(); return; }
    closePop();

    const code = post?.code?.();
    if (!code) return;
    const isReel = !!post.reel;
    const mediaId = IGB.mediaId(code);

    const selected = new Map();
    const sentKeys = new Set();
    let recent = recentCache || [];
    let searchRes = null;
    let query = '';
    let loading = !recentCache;
    let loadErr = '';
    let sendingAll = false;
    let searchSeq = 0;

    const searchInp = h('input', {
      class: 'igb-share-search', type: 'search', placeholder: 'Search people or groups…',
      'aria-label': 'Search people or groups', spellcheck: 'false', autocomplete: 'off'
    });
    const listEl = h('div', { class: 'igb-share-list', role: 'listbox', 'aria-multiselectable': 'true' });
    const noteInp = h('input', {
      class: 'igb-share-note', type: 'text', placeholder: 'Add a note…',
      'aria-label': 'Optional note', autocomplete: 'off'
    });
    const sendAllBtn = h('button', { class: 'igb-share-send-all', type: 'button', disabled: true }, 'Send');

    popAnchor = anchorEl;
    pop = h('div', { class: 'igb-root igb-share-pop', role: 'dialog', 'aria-label': 'Quick Share' },
      h('div', { class: 'igb-share-head' },
        searchInp,
        h('button', { class: 'igb-share-close', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', onclick: closePop }, '✕')
      ),
      listEl,
      h('div', { class: 'igb-share-foot' }, noteInp, sendAllBtn)
    );

    function updateFooter() {
      const n = selected.size;
      sendAllBtn.disabled = sendingAll || n === 0;
      sendAllBtn.textContent = sendingAll ? 'Sending…' : (n > 0 ? `Send to ${n}` : 'Send');
    }

    async function doSendAll() {
      if (sendingAll || selected.size === 0) return;
      const targets = [...selected.values()];
      const note = noteInp.value.trim();
      sendingAll = true;
      updateFooter();
      const results = await Promise.allSettled(targets.map(r => sendToOne(mediaId, isReel, r, note)));
      sendingAll = false;
      let okCount = 0;
      const failed = [];
      results.forEach((res, i) => {
        if (res.status === 'fulfilled') {
          okCount++;
          sentKeys.add(rKey(targets[i]));
          selected.delete(rKey(targets[i]));
        } else {
          failed.push(targets[i].name);
        }
      });
      if (okCount === targets.length) {
        const label = okCount === 1 ? targets[0].name : `${okCount} chats`;
        IGB.toast?.(`Sent to ${label}.`);
        closePop();
        return;
      }
      if (okCount > 0) IGB.toast?.(`Sent to ${okCount}, failed: ${failed.join(', ')}.`);
      else IGB.toast?.(`Could not send (${results[0]?.reason?.message || 'error'}).`);
      updateFooter();
      renderList();
    }

    async function doSendOne(r, btn) {
      const k = rKey(r);
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = '…';
      try {
        await sendToOne(mediaId, isReel, r, noteInp.value.trim());
        sentKeys.add(k);
        selected.delete(k);
        btn.textContent = '✓';
        btn.classList.add('sent');
        IGB.toast?.(`Sent to ${r.name}.`);
        updateFooter();
        renderList();
      } catch (err) {
        console.warn('[IGB] quick share failed', err);
        btn.disabled = false;
        btn.textContent = 'Send';
        IGB.toast?.(`Could not send to ${r.name} (${err.message}).`);
      }
    }

    function makeRow(r, isPinned) {
      const k = rKey(r);
      const isSel = selected.has(k);
      const isSent = sentKeys.has(k);
      const cb = h('input', {
        class: 'igb-share-cb', type: 'checkbox', checked: isSel || false, tabIndex: '-1',
        'aria-label': `Select ${r.name}`,
        onclick: e => { e.stopPropagation(); toggleSelect(); }
      });
      function toggleSelect() {
        if (selected.has(k)) selected.delete(k);
        else selected.set(k, r);
        cb.checked = selected.has(k);
        row.classList.toggle('sel', cb.checked);
        row.setAttribute('aria-selected', String(cb.checked));
        updateFooter();
      }
      const oneBtn = h('button', {
        class: 'igb-share-one' + (isSent ? ' sent' : ''), type: 'button',
        title: `Send to ${r.name}`, disabled: isSent || false,
        onclick: e => { e.stopPropagation(); doSendOne(r, oneBtn); }
      }, isSent ? '✓' : 'Send');
      const pinBtn = h('button', {
        class: 'igb-share-pin' + (isPinned ? ' on' : ''), type: 'button',
        title: isPinned ? 'Unpin' : 'Pin to top', 'aria-label': isPinned ? `Unpin ${r.name}` : `Pin ${r.name}`,
        'aria-pressed': String(isPinned),
        onclick: async e => {
          e.stopPropagation();
          await togglePin(r);
          renderList();
        }
      }, IGB.icon('pin'));
      const row = h('div', {
        class: 'igb-share-row' + (isSel ? ' sel' : ''),
        role: 'option', 'aria-selected': String(isSel), 'data-key': k,
        onclick: toggleSelect
      },
        cb,
        avatarEl(r),
        h('div', { class: 'igb-share-info' },
          h('div', { class: 'igb-share-name' }, r.name),
          r.sub ? h('div', { class: 'igb-share-sub' }, r.sub) : ''
        ),
        oneBtn,
        pinBtn
      );
      return row;
    }

    function renderList() {
      const q = query.trim().toLowerCase();
      const pinnedAll = getPinned();
      const pinnedKeys = new Set(pinnedAll.map(rKey));
      const pinned = q
        ? pinnedAll.filter(r => r.name.toLowerCase().includes(q) || (r.sub || '').toLowerCase().includes(q))
        : pinnedAll;
      const source = q ? (searchRes || []) : recent;
      const rest = source.filter(r => !pinnedKeys.has(rKey(r)));

      const kids = [];
      if (pinned.length) {
        kids.push(h('div', { class: 'igb-share-sec' }, 'Pinned'));
        for (const r of pinned) kids.push(makeRow(r, true));
      }
      if (loading) {
        kids.push(h('div', { class: 'igb-share-msg' }, 'Loading…'));
      } else if (loadErr) {
        kids.push(h('div', { class: 'igb-share-msg igb-share-err' }, loadErr));
      } else if (rest.length) {
        kids.push(h('div', { class: 'igb-share-sec' }, q ? 'Search results' : 'Recent'));
        for (const r of rest) kids.push(makeRow(r, false));
      } else if (!pinned.length) {
        kids.push(h('div', { class: 'igb-share-msg' }, q ? 'No matches.' : 'No recent chats found.'));
      }
      listEl.replaceChildren(...kids);
      positionPop();
    }

    searchInp.addEventListener('input', () => {
      query = searchInp.value;
      clearTimeout(searchT);
      const q = query.trim();
      if (!q) {
        searchRes = null;
        loading = false;
        loadErr = '';
        renderList();
        return;
      }
      const seq = ++searchSeq;
      loading = true;
      loadErr = '';
      renderList();
      searchT = setTimeout(async () => {
        try {
          const res = await searchRecipients(q);
          if (seq !== searchSeq || !pop) return;
          searchRes = res;
          loading = false;
          renderList();
        } catch (err) {
          if (seq !== searchSeq || !pop) return;
          loading = false;
          loadErr = 'Search failed: ' + err.message;
          renderList();
        }
      }, 220);
    });

    noteInp.addEventListener('keydown', e => {
      if (e.key === 'Enter' && selected.size > 0) {
        e.preventDefault();
        doSendAll();
      }
    });
    searchInp.addEventListener('keydown', e => {
      if (e.key === 'Enter' && selected.size > 0) {
        e.preventDefault();
        doSendAll();
      }
    });
    sendAllBtn.addEventListener('click', doSendAll);

    document.body.append(pop);
    updateFooter();
    renderList();
    addEventListener('pointerdown', onOutside, true);
    addEventListener('keydown', onKey, true);
    addEventListener('resize', positionPop);
    searchInp.focus({ preventScroll: true });

    if (!recentCache) {
      fetchRecent().then(list => {
        if (!pop) return;
        recent = list;
        loading = false;
        renderList();
      }, err => {
        if (!pop) return;
        loading = false;
        loadErr = 'Could not load chats: ' + err.message;
        renderList();
      });
    }
  };

  IGB.shareButton = post => h('button', {
    class: 'igb-tool igb-share-btn', type: 'button',
    title: 'Quick Share (pinned chats + multi-select)', 'aria-label': 'Quick Share',
    onclick: e => {
      e.preventDefault();
      e.stopPropagation();
      IGB.openQuickShare(e.currentTarget, post);
    }
  }, IGB.icon('share'));
})();
