const banner = document.getElementById('banner');
const videosEl = document.getElementById('videos');
const logEl = document.getElementById('log');
const metaEl = document.getElementById('meta');
const autoEl = document.getElementById('autoPost');

let currentState = null;

function statusChip(name, post) {
  const s = (post && post.status) || 'queued';
  return `<span class="status ${s}" title="${(post && post.error) || ''}">${name}: ${s}</span>`;
}

function fileCell(v) {
  if (v.fileErased) {
    return `<div>File erased</div>
      <form class="file-form" data-id="${v.id}">
        <input type="file" name="file" accept="video/*">
        <input type="url" name="fileUrl" placeholder="or public file URL">
        <button type="submit">Re-attach</button>
      </form>`;
  }
  const attach = `<form class="file-form" data-id="${v.id}">
        <input type="file" name="file" accept="video/*">
        <input type="url" name="fileUrl" placeholder="or public file URL">
        <button type="submit">Attach</button>
      </form>`;
  if (v.hasFile) {
    const note = escapeHtml((currentState && currentState.retentionNote) || '');
    return `<div>${escapeHtml(v.fileName || 'attached')}</div>
      <button type="button" class="download secondary" data-id="${v.id}">Download</button>
      <p class="note">${note}</p>
      ${attach}`;
  }
  return `<div>Needed</div>${attach}`;
}

function render(state) {
  currentState = state;
  metaEl.textContent = `${state.dryRun ? 'DRY_RUN on · ' : ''}${state.store} store · channel ${state.channelId}`;
  autoEl.checked = !!state.autoPost;
  const missing = Object.entries(state.connections)
    .filter(([k, c]) => k !== 'spotify' && !c.connected)
    .map(([k]) => k);
  banner.innerHTML = state.dryRun
    ? `<div class="banner warn">DRY_RUN is on. The pipeline logs what it would post and never publishes.</div>`
    : '';
  if (missing.length) {
    banner.innerHTML += `<div class="banner warn">Not attached yet: ${missing.join(', ')}. Finish that on <a href="/setup">Setup</a>.</div>`;
  }
  if (!state.videos.length) {
    videosEl.innerHTML = `<p class="sub">No videos yet. Use “Check YouTube now”, or wait for the watcher.</p>`;
  } else {
    videosEl.innerHTML = `<table><thead><tr>
      <th>Video</th><th>File</th><th>Status</th><th></th>
    </tr></thead><tbody>${state.videos.map(v => `
      <tr>
        <td><strong>${escapeHtml(v.title)}</strong><br>
          <a href="${v.youtubeUrl}" target="_blank" rel="noopener">${v.id}</a>
          ${v.isShort ? ' · Short' : ''}
        </td>
        <td>${fileCell(v)}</td>
        <td>
          ${statusChip('TikTok', v.posts.tiktok)}
          ${statusChip('Instagram', v.posts.instagram)}
          ${statusChip('Facebook', v.posts.facebook)}
          ${statusChip('Spotify', v.posts.spotify)}
        </td>
        <td>
          <button type="button" class="copy-tiktok secondary" data-id="${v.id}" ${v.tiktokCaption ? '' : 'disabled'}>Copy TikTok caption</button>
          <textarea class="copy-source hidden" readonly aria-hidden="true">${escapeHtml(v.tiktokCaption || '')}</textarea>
          <button type="button" class="go" data-id="${v.id}" ${v.hasFile || (v.captions && v.captions.overrideFileUrl) ? '' : 'disabled'}>Go</button>
        </td>
      </tr>
      <tr><td colspan="4"><details><summary>Captions</summary>
        <div class="caps">${escapeHtml((v.captions && (v.captions.tiktok + '\n\n' + v.captions.instagram)) || '')}</div>
      </details></td></tr>
    `).join('')}</tbody></table>`;
  }
  logEl.innerHTML = (state.logs || []).map(l =>
    `<div>[${escapeHtml(l.createdAt || '')}] ${l.platform || 'app'} · ${escapeHtml(l.message || '')}</div>`
  ).join('') || '<div class="sub">No log entries yet.</div>';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function copyTikTokCaption(btn) {
  const ta = btn.parentElement.querySelector('.copy-source');
  const text = ta ? ta.value : '';
  const done = () => {
    const prev = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = prev; }, 1600);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(ta, done));
  } else {
    fallbackCopy(ta, done);
  }
}

function fallbackCopy(ta, done) {
  if (!ta) return;
  ta.classList.remove('hidden');
  ta.focus();
  ta.select();
  try { document.execCommand('copy'); } catch (err) { /* ignore */ }
  ta.classList.add('hidden');
  done();
}

async function load() {
  const res = await fetch('/api/state');
  if (res.status === 401) { location.href = '/login'; return; }
  render(await res.json());
}

autoEl.addEventListener('change', async () => {
  await fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ autoPost: autoEl.checked }),
  });
  load();
});

document.getElementById('watch').addEventListener('click', async () => {
  const res = await fetch('/api/watch', { method: 'POST' });
  const data = await res.json();
  if (!res.ok) { banner.innerHTML = `<div class="banner bad">${data.error || 'Watch failed'}</div>`; return; }
  render(data.state);
});

document.body.addEventListener('submit', async (e) => {
  const form = e.target.closest('.file-form');
  if (!form) return;
  e.preventDefault();
  const id = form.getAttribute('data-id');
  const fd = new FormData();
  const file = form.querySelector('input[type=file]').files[0];
  const fileUrl = form.querySelector('input[name=fileUrl]').value.trim();
  if (file) fd.append('file', file);
  if (fileUrl) fd.append('fileUrl', fileUrl);
  const res = await fetch(`/api/videos/${id}/file`, { method: 'POST', body: fd });
  const data = await res.json();
  if (!res.ok) { banner.innerHTML = `<div class="banner bad">${data.error || 'Upload failed'}</div>`; return; }
  render(data.state);
});

document.body.addEventListener('click', async (e) => {
  const copy = e.target.closest('.copy-tiktok');
  if (copy) {
    copyTikTokCaption(copy);
    return;
  }
  const dl = e.target.closest('.download');
  if (dl) {
    const msg = (currentState && currentState.retentionDisclaimer) || '';
    if (!window.confirm(msg)) return;
    window.location = `/api/videos/${dl.dataset.id}/download`;
    return;
  }
  const btn = e.target.closest('.go');
  if (!btn) return;
  btn.disabled = true;
  const res = await fetch(`/api/videos/${btn.dataset.id}/go`, { method: 'POST' });
  const data = await res.json();
  btn.disabled = false;
  if (!res.ok) { banner.innerHTML = `<div class="banner bad">${data.error || 'Go failed'}</div>`; if (data.state) render(data.state); return; }
  render(data.state);
});

load();
