const qs = new URLSearchParams(location.search);
const flash = document.getElementById('flash');
if (qs.get('connected')) {
  flash.innerHTML = `<div class="banner ok">${qs.get('connected')} is connected.</div>`;
}
if (qs.get('error')) {
  flash.innerHTML = `<div class="banner bad">${qs.get('error')}</div>`;
}

const labels = {
  google: { name: 'YouTube (Google)', note: 'Optional. Scope: youtube.readonly, for richer metadata. The RSS watcher works without it.' },
  meta: { name: 'Facebook and Instagram (Meta)', note: 'One Facebook Login covers the Page and the linked Instagram professional account. Permissions: instagram_basic, instagram_content_publish, pages_show_list, pages_manage_posts, pages_read_engagement.' },
  tiktok: { name: 'TikTok', note: 'Scope: video.upload, for automatic inbox drafts. Direct Post is not used for unattended posting.' },
  spotify: { name: 'Spotify', note: 'No posting API. Stays a manual checklist in Spotify for Artists.' },
};

async function load() {
  const res = await fetch('/api/state');
  if (res.status === 401) { location.href = '/login'; return; }
  const state = await res.json();
  const box = document.getElementById('platforms');
  box.innerHTML = Object.entries(labels).map(([key, info]) => {
    const c = state.connections[key] || {};
    const ok = c.connected;
    const configured = c.configured || c.manual;
    let action = '';
    if (c.manual) action = '<span class="miss">Manual only</span>';
    else if (ok) action = `<form method="post" action="/api/connections/${key}/disconnect" onsubmit="event.preventDefault(); disconnect('${key}')"><span class="check">Connected</span> <button class="secondary" type="submit">Disconnect</button></form>`;
    else if (!configured) action = `<span class="miss">Set the app keys in the environment first</span>`;
    else action = `<a class="btn" href="/auth/${key}">Attach ${info.name}</a>`;
    return `<section style="margin:0 0 18px;padding:0 0 18px;border-bottom:1px solid var(--line)">
      <h2>${ok ? '✓ ' : ''}${info.name}</h2>
      <p class="sub">${info.note}</p>
      ${action}
    </section>`;
  }).join('');
}

async function disconnect(platform) {
  await fetch('/api/connections/' + platform + '/disconnect', { method: 'POST' });
  location.href = '/setup';
}

load();
