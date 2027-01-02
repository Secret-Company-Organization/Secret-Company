// Count page loads only. Never inspect account, profile, form or search data.
(() => {
  'use strict';
  const choice = document.getElementById('home-metrics');
  const home = document.getElementById('home');
  if (!choice || !home) return;
  const preference = 'sc.homeMetrics.v1';
  let sent = false;
  function count() {
    if (sent || !choice.checked || location.pathname !== '/' ||
        location.search || location.hash || !home.getClientRects().length ||
        !window.crypto?.randomUUID) return;
    sent = true;
    fetch('https://us.i.posthog.com/i/v0/e/', {
      method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer',
      redirect: 'error', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        api_key: 'phc_xUufVcdqPLZdveezitzKjNaPPZpHQcqLfkYMRdT2MTwd',
        event: 'home_opened',
        properties: {
          distinct_id: crypto.randomUUID(),
          $process_person_profile: false,
          $geoip_disable: true
        }
      })
    }).catch(() => {}); // Analytics must never interrupt navigation.
  }
  try {
    choice.checked = localStorage.getItem(preference) === 'yes';
  } catch { choice.checked = false; }
  choice.addEventListener('change', () => {
    try {
      if (choice.checked) localStorage.setItem(preference, 'yes');
      else localStorage.removeItem(preference);
    } catch {
      document.getElementById('metrics-status').textContent =
        'Não foi possível salvar a preferência neste navegador.';
    }
    count();
  });
  window.addEventListener('storage', event => {
    if (event.key === preference || event.key === null) choice.checked = event.newValue === 'yes';
  });
  count();
})();
