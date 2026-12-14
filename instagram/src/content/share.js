/* Quick Share popover: compact DM share menu beside a post or in the lightbox, with custom Quick
   Groups, pinned people/groups, recent & search recipients (PolarisShareSheetV3 GraphQL),
   click-hold-drag multi-select, quick 1-click send, and optional note (IGDirectMediaShareMutation /
   IGDirectReelShareMutation / IGDirectTextSendMutation). */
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
  const cleanRecipient = r => ({ type: r.type, id: r.id, name: r.name, sub: r.sub || '', avatar: r.avatar || '' });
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

  // ---------- pinned & custom groups storage ----------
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
      : [cleanRecipient(r), ...cur];
    IGB.settings.pinnedShareRecipients = next;
    await IGB.saveSetting('pinnedShareRecipients', next);
    return !exists;
  }

  function getGroups() {
    const arr = IGB.settings.shareGroups;
    return Array.isArray(arr) ? arr.filter(g => g && g.id && g.name && Array.isArray(g.members) && g.members.length) : [];
  }
  async function saveGroup(name, members) {
    const cleanName = name.trim();
    if (!cleanName || !members.length) return null;
    const cur = getGroups();
    const existing = cur.find(g => g.name.toLowerCase() === cleanName.toLowerCase());
    const entry = {
      id: existing ? existing.id : 'g_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: cleanName,
      members: members.map(cleanRecipient)
    };
    const next = existing ? cur.map(g => (g.id === existing.id ? entry : g)) : [entry, ...cur];
    IGB.settings.shareGroups = next;
    await IGB.saveSetting('shareGroups', next);
    return entry;
  }
  async function deleteGroup(id) {
    const next = getGroups().filter(g => g.id !== id);
    IGB.settings.shareGroups = next;
    await IGB.saveSetting('shareGroups', next);
  }

  // ---------- popover & hover flyout UI ----------
  let pop = null, popAnchor = null, searchT = 0;
  let dragCleanup = null;
  let hoverEl = null, hoverAnchor = null, hoverOpenT = 0, hoverCloseT = 0;

  function closeHover() {
    clearTimeout(hoverOpenT); hoverOpenT = 0;
    clearTimeout(hoverCloseT); hoverCloseT = 0;
    if (!hoverEl) return;
    hoverEl.remove();
    hoverEl = null;
    hoverAnchor = null;
  }

  function closePop() {
    if (!pop) return;
    clearTimeout(searchT);
    dragCleanup?.();
    dragCleanup = null;
    pop.remove();
    pop = null;
    popAnchor = null;
    removeEventListener('pointerdown', onOutside, true);
    removeEventListener('keydown', onKey, true);
    removeEventListener('resize', positionPop);
  }
  IGB.shareOpen = () => !!(pop || hoverEl);
  IGB.closeQuickShare = () => { closeHover(); closePop(); };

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
    const pw = pop.offsetWidth || 312;
    const ph = pop.offsetHeight || 400;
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

  // Instagram's picture URLs are signed and expire (`oe=`), so the one saved with a pin stops loading.
  // Find the current one (recent chats, then a search by username or name) and save it to the pin.
  const freshAvatars = new Map(); // rKey -> Promise<url or ''>
  let lookups = Promise.resolve(); // one at a time: a whole pinned list can fail at once
  function freshAvatar(r) {
    const k = rKey(r);
    if (!freshAvatars.has(k)) {
      const match = list => list.find(x => rKey(x) === k && x.avatar && x.avatar !== r.avatar)?.avatar;
      lookups = lookups.then(async () => {
        const q = r.sub?.startsWith('@') ? r.sub.slice(1) : r.name;
        const url = match(await fetchRecent()) || match(await searchRecipients(q)) || '';
        const pinned = getPinned();
        if (url && pinned.some(p => rKey(p) === k)) {
          const next = pinned.map(p => (rKey(p) === k ? { ...p, avatar: url } : p));
          IGB.settings.pinnedShareRecipients = next;
          await IGB.saveSetting('pinnedShareRecipients', next);
        }
        return url;
      }).catch(() => '');
      freshAvatars.set(k, lookups);
    }
    return freshAvatars.get(k);
  }

  function avatarEl(r, retry = true) {
    const letter = (r.name || r.sub || '?').replace(/^@/, '').charAt(0).toUpperCase() || '?';
    const fallback = h('span', { class: 'igb-share-av igb-share-av-fb', 'aria-hidden': 'true' }, letter);
    if (!r.avatar) return fallback;
    const img = h('img', { class: 'igb-share-av', src: r.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', () => {
      img.replaceWith(fallback);
      if (retry) freshAvatar(r).then(url => { if (url) fallback.replaceWith(avatarEl({ ...r, avatar: url }, false)); });
    }, { once: true });
    return img;
  }

  IGB.openQuickShare = function (anchorEl, post) {
    closeHover();
    if (pop && popAnchor === anchorEl) { closePop(); return; }
    closePop();

    const code = post?.code?.();
    if (!code) return;
    const isReel = !!post.reel;
    const mediaId = IGB.mediaId(code);

    const selected = new Map();
    const sentKeys = new Set();
    const sentGroups = new Set();
    const rowMap = new Map(); // rKey -> { r, row, cb }
    let recent = recentCache || [];
    let searchRes = null;
    let query = '';
    let loading = !recentCache;
    let loadErr = '';
    let sendingAll = false;
    let creatingGroup = false;
    let searchSeq = 0;

    // Click-hold-drag multi-select state
    let dragSel = null; // { state: boolean }
    let suppressClick = false;

    const searchInp = h('input', {
      class: 'igb-share-search', type: 'search', placeholder: 'Search people or groups…',
      'aria-label': 'Search people or groups', spellcheck: 'false', autocomplete: 'off'
    });
    const listEl = h('div', { class: 'igb-share-list', role: 'listbox', 'aria-multiselectable': 'true' });
    const groupBar = h('div', { class: 'igb-share-gbar', hidden: true });
    const groupNameInp = h('input', {
      class: 'igb-share-gname', type: 'text', placeholder: 'Group name…',
      'aria-label': 'Group name', autocomplete: 'off'
    });
    const groupSaveBtn = h('button', { class: 'igb-share-gsave', type: 'button' }, 'Save');
    const groupCancelBtn = h('button', { class: 'igb-share-gcancel', type: 'button', title: 'Cancel' }, '✕');
    groupBar.append(groupNameInp, groupSaveBtn, groupCancelBtn);

    const noteInp = h('input', {
      class: 'igb-share-note', type: 'text', placeholder: 'Add a note…',
      'aria-label': 'Optional note', autocomplete: 'off'
    });
    const newGroupBtn = h('button', {
      class: 'igb-share-new-grp', type: 'button', hidden: true,
      title: 'Save selected people as a Quick Group'
    }, '+ Group');
    const sendAllBtn = h('button', { class: 'igb-share-send-all', type: 'button', disabled: true }, 'Send');

    popAnchor = anchorEl;
    pop = h('div', { class: 'igb-root igb-share-pop', role: 'dialog', 'aria-label': 'Quick Share' },
      h('div', { class: 'igb-share-head' },
        searchInp,
        h('button', { class: 'igb-share-close', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close', onclick: closePop }, '✕')
      ),
      listEl,
      groupBar,
      h('div', { class: 'igb-share-foot' }, noteInp, newGroupBtn, sendAllBtn)
    );

    function setRowSelected(k, r, on) {
      const had = selected.has(k);
      if (on === had) return;
      if (on) selected.set(k, r);
      else selected.delete(k);
      const entry = rowMap.get(k);
      if (entry) {
        entry.cb.checked = on;
        entry.row.classList.toggle('sel', on);
        entry.row.setAttribute('aria-selected', String(on));
      }
    }

    function syncGroupHighlights() {
      for (const el of listEl.querySelectorAll('.igb-share-group-row')) {
        const g = getGroups().find(x => x.id === el.dataset.groupId);
        const allIn = !!g && g.members.every(m => selected.has(rKey(m)));
        el.classList.toggle('sel', allIn);
      }
    }

    function updateFooter() {
      const n = selected.size;
      sendAllBtn.disabled = sendingAll || n === 0;
      sendAllBtn.textContent = sendingAll ? 'Sending…' : (n > 0 ? `Send to ${n}` : 'Send');
      newGroupBtn.hidden = n < 1 || creatingGroup;
      if (n === 0 && creatingGroup) {
        creatingGroup = false;
        groupBar.hidden = true;
      }
      syncGroupHighlights();
    }

    function endDrag() {
      if (!dragSel) return;
      dragSel = null;
      listEl.classList.remove('dragging');
      setTimeout(() => { suppressClick = false; }, 0);
    }
    const onDragMove = e => {
      if (!dragSel) return;
      if (!(e.buttons & 1)) { endDrag(); return; }
      const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.igb-share-row');
      if (!hit || !listEl.contains(hit)) return;
      const k = hit.dataset.key;
      const entry = rowMap.get(k);
      if (entry) {
        setRowSelected(k, entry.r, dragSel.state);
        updateFooter();
      }
    };
    addEventListener('pointermove', onDragMove, true);
    addEventListener('pointerup', endDrag, true);
    addEventListener('pointercancel', endDrag, true);
    addEventListener('blur', endDrag);
    dragCleanup = () => {
      removeEventListener('pointermove', onDragMove, true);
      removeEventListener('pointerup', endDrag, true);
      removeEventListener('pointercancel', endDrag, true);
      removeEventListener('blur', endDrag);
    };

    async function doSendBatch(targets, labelOnAll) {
      if (sendingAll || !targets.length) return false;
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
        const label = labelOnAll || (okCount === 1 ? targets[0].name : `${okCount} chats`);
        IGB.toast?.(`Sent to ${label}.`);
        return true;
      }
      if (okCount > 0) IGB.toast?.(`Sent to ${okCount}, failed: ${failed.join(', ')}.`);
      else IGB.toast?.(`Could not send (${results[0]?.reason?.message || 'error'}).`);
      updateFooter();
      renderList();
      return false;
    }

    async function doSendAll() {
      if (await doSendBatch([...selected.values()])) closePop();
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

    async function doSendGroup(g, btn) {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.textContent = '…';
      const ok = await doSendBatch(g.members, `${g.name} (${g.members.length})`);
      if (ok) {
        sentGroups.add(g.id);
        btn.textContent = '✓';
        btn.classList.add('sent');
        updateFooter();
        renderList();
      } else {
        btn.disabled = false;
        btn.textContent = 'Send';
      }
    }

    function makeGroupRow(g) {
      const allIn = g.members.every(m => selected.has(rKey(m)));
      const isSent = sentGroups.has(g.id);
      const preview = g.members.map(m => m.name).join(', ');
      const sendBtn = h('button', {
        class: 'igb-share-one' + (isSent ? ' sent' : ''), type: 'button',
        title: `Send to ${g.name} (${g.members.length})`, disabled: isSent || false,
        onclick: e => { e.stopPropagation(); doSendGroup(g, sendBtn); }
      }, isSent ? '✓' : 'Send');
      const delBtn = h('button', {
        class: 'igb-share-gdel', type: 'button',
        title: `Delete group ${g.name}`, 'aria-label': `Delete group ${g.name}`,
        onclick: async e => {
          e.stopPropagation();
          await deleteGroup(g.id);
          renderList();
        }
      }, '✕');
      return h('div', {
        class: 'igb-share-group-row' + (allIn ? ' sel' : ''),
        'data-group-id': g.id,
        title: `Click to select/unselect all ${g.members.length} members`,
        onclick: () => {
          const selectAll = !g.members.every(m => selected.has(rKey(m)));
          for (const m of g.members) setRowSelected(rKey(m), m, selectAll);
          updateFooter();
        }
      },
        h('span', { class: 'igb-share-gbadge', 'aria-hidden': 'true' }, String(g.members.length)),
        h('div', { class: 'igb-share-info' },
          h('div', { class: 'igb-share-name' }, g.name),
          h('div', { class: 'igb-share-sub' }, preview)
        ),
        sendBtn,
        delBtn
      );
    }

    function makeRow(r, isPinned) {
      const k = rKey(r);
      const isSel = selected.has(k);
      const isSent = sentKeys.has(k);
      const cb = h('input', {
        class: 'igb-share-cb', type: 'checkbox', checked: isSel || false, tabIndex: '-1',
        'aria-label': `Select ${r.name}`,
        onclick: e => {
          e.stopPropagation();
          if (suppressClick) { e.preventDefault(); return; }
          setRowSelected(k, r, !selected.has(k));
          updateFooter();
        }
      });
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
        onpointerdown: e => {
          if (e.button !== 0 || e.target.closest('button')) return;
          e.preventDefault();
          const nextState = !selected.has(k);
          dragSel = { state: nextState };
          suppressClick = true;
          listEl.classList.add('dragging');
          setRowSelected(k, r, nextState);
          updateFooter();
        },
        onclick: () => {
          if (suppressClick) return;
          setRowSelected(k, r, !selected.has(k));
          updateFooter();
        }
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
      rowMap.set(k, { r, row, cb });
      return row;
    }

    function renderList() {
      rowMap.clear();
      const q = query.trim().toLowerCase();
      const groupsAll = getGroups();
      const groups = q
        ? groupsAll.filter(g => g.name.toLowerCase().includes(q) || g.members.some(m => m.name.toLowerCase().includes(q) || (m.sub || '').toLowerCase().includes(q)))
        : groupsAll;
      const pinnedAll = getPinned();
      const pinnedKeys = new Set(pinnedAll.map(rKey));
      const pinned = q
        ? pinnedAll.filter(r => r.name.toLowerCase().includes(q) || (r.sub || '').toLowerCase().includes(q))
        : pinnedAll;
      const source = q ? (searchRes || []) : recent;
      const rest = source.filter(r => !pinnedKeys.has(rKey(r)));

      const kids = [];
      if (groups.length) {
        kids.push(h('div', { class: 'igb-share-sec' }, 'Groups'));
        for (const g of groups) kids.push(makeGroupRow(g));
      }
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
      } else if (!pinned.length && !groups.length) {
        kids.push(h('div', { class: 'igb-share-msg' }, q ? 'No matches.' : 'No recent chats found.'));
      }
      listEl.replaceChildren(...kids);
      positionPop();
    }

    // Group creation bar
    newGroupBtn.addEventListener('click', () => {
      creatingGroup = true;
      groupBar.hidden = false;
      newGroupBtn.hidden = true;
      groupNameInp.value = '';
      groupNameInp.focus({ preventScroll: true });
      positionPop();
    });
    async function commitGroup() {
      const name = groupNameInp.value.trim();
      if (!name || !selected.size) return;
      const saved = await saveGroup(name, [...selected.values()]);
      creatingGroup = false;
      groupBar.hidden = true;
      if (saved) IGB.toast?.(`Saved group "${saved.name}" (${saved.members.length}).`);
      updateFooter();
      renderList();
    }
    groupSaveBtn.addEventListener('click', commitGroup);
    groupCancelBtn.addEventListener('click', () => {
      creatingGroup = false;
      groupBar.hidden = true;
      updateFooter();
      positionPop();
    });
    groupNameInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); commitGroup(); }
      else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        creatingGroup = false;
        groupBar.hidden = true;
        updateFooter();
      }
    });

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

  function positionNear(el, anchor, pad = 6) {
    const ar = anchor.getBoundingClientRect();
    const pw = el.offsetWidth || 210;
    const ph = el.offsetHeight || 220;
    const margin = 8;
    let x = ar.right + pad;
    if (x + pw > innerWidth - margin) x = ar.left - pw - pad;
    if (x < margin) x = Math.max(margin, innerWidth - pw - margin);
    let y = ar.top;
    if (y + ph > innerHeight - margin) y = innerHeight - ph - margin;
    if (y < margin) y = margin;
    el.style.left = Math.round(x) + 'px';
    el.style.top = Math.round(y) + 'px';
  }

  function scheduleHoverClose() {
    clearTimeout(hoverOpenT); hoverOpenT = 0;
    clearTimeout(hoverCloseT);
    hoverCloseT = setTimeout(closeHover, 180);
  }

  function openHoverMenu(anchorEl, post) {
    if (pop) return;
    if (hoverEl && hoverAnchor === anchorEl) { clearTimeout(hoverCloseT); return; }
    closeHover();
    const code = post?.code?.();
    if (!code) return;
    const isReel = !!post.reel;
    const mediaId = IGB.mediaId(code);

    const groups = getGroups();
    const pinned = getPinned();
    const hasCustom = pinned.length > 0 || groups.length > 0;

    hoverAnchor = anchorEl;
    const body = h('div', { class: 'igb-share-hlist' });
    hoverEl = h('div', { class: 'igb-root igb-share-hover', role: 'menu', 'aria-label': 'Quick send' },
      h('div', { class: 'igb-share-hhead' }, hasCustom ? 'Quick send' : 'Top 5'),
      body
    );
    hoverEl.addEventListener('mouseenter', () => clearTimeout(hoverCloseT));
    hoverEl.addEventListener('mouseleave', scheduleHoverClose);

    function makeHoverPerson(r) {
      const status = h('span', { class: 'igb-share-hgo' }, 'Send');
      const btn = h('button', {
        class: 'igb-share-hitem', type: 'button', role: 'menuitem', 'data-key': rKey(r),
        onclick: async e => {
          e.preventDefault(); e.stopPropagation();
          if (btn.disabled) return;
          btn.disabled = true;
          status.textContent = '…';
          try {
            await sendToOne(mediaId, isReel, r, '');
            btn.classList.add('sent');
            status.textContent = '✓';
            IGB.toast?.(`Sent to ${r.name}.`);
          } catch (err) {
            btn.disabled = false;
            status.textContent = 'Send';
            IGB.toast?.(`Could not send to ${r.name} (${err.message}).`);
          }
        }
      }, avatarEl(r), h('span', { class: 'igb-share-hname' }, r.name), status);
      return btn;
    }

    function makeHoverGroup(g) {
      const status = h('span', { class: 'igb-share-hgo' }, 'Send');
      const btn = h('button', {
        class: 'igb-share-hitem', type: 'button', role: 'menuitem', 'data-group-id': g.id,
        onclick: async e => {
          e.preventDefault(); e.stopPropagation();
          if (btn.disabled) return;
          btn.disabled = true;
          status.textContent = '…';
          const res = await Promise.allSettled(g.members.map(m => sendToOne(mediaId, isReel, m, '')));
          const ok = res.filter(x => x.status === 'fulfilled').length;
          if (ok === g.members.length) {
            btn.classList.add('sent');
            status.textContent = '✓';
            IGB.toast?.(`Sent to ${g.name} (${ok}).`);
          } else {
            btn.disabled = false;
            status.textContent = 'Send';
            IGB.toast?.(ok > 0 ? `Sent to ${ok}/${g.members.length} in ${g.name}.` : `Could not send to ${g.name}.`);
          }
        }
      },
        h('span', { class: 'igb-share-gbadge igb-share-hgbadge', 'aria-hidden': 'true' }, String(g.members.length)),
        h('span', { class: 'igb-share-hname' }, g.name),
        status
      );
      return btn;
    }

    document.body.append(hoverEl);
    if (hasCustom) {
      const items = [...groups.map(makeHoverGroup), ...pinned.map(makeHoverPerson)];
      body.replaceChildren(...items);
      positionNear(hoverEl, anchorEl, 6);
    } else if (recentCache) {
      const top5 = recentCache.slice(0, 5);
      body.replaceChildren(...(top5.length ? top5.map(makeHoverPerson) : [h('div', { class: 'igb-share-hmsg' }, 'No recent chats.')]));
      positionNear(hoverEl, anchorEl, 6);
    } else {
      body.replaceChildren(h('div', { class: 'igb-share-hmsg' }, 'Loading…'));
      positionNear(hoverEl, anchorEl, 6);
      fetchRecent().then(list => {
        if (!hoverEl || hoverAnchor !== anchorEl) return;
        const top5 = list.slice(0, 5);
        body.replaceChildren(...(top5.length ? top5.map(makeHoverPerson) : [h('div', { class: 'igb-share-hmsg' }, 'No recent chats.')]));
        positionNear(hoverEl, anchorEl, 6);
      }, () => {
        if (!hoverEl || hoverAnchor !== anchorEl) return;
        body.replaceChildren(h('div', { class: 'igb-share-hmsg' }, 'Click ✈ to open.'));
        positionNear(hoverEl, anchorEl, 6);
      });
    }
  }

  IGB.shareButton = post => h('button', {
    class: 'igb-tool igb-share-btn', type: 'button',
    title: 'Quick Share (hover for quick send, click for full menu)', 'aria-label': 'Quick Share',
    onmouseenter: e => {
      if (pop) return;
      const btn = e.currentTarget;
      clearTimeout(hoverCloseT);
      clearTimeout(hoverOpenT);
      hoverOpenT = setTimeout(() => openHoverMenu(btn, post), 140);
    },
    onmouseleave: scheduleHoverClose,
    onclick: e => {
      e.preventDefault();
      e.stopPropagation();
      IGB.openQuickShare(e.currentTarget, post);
    }
  }, IGB.icon('share'));
})();
