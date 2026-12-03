(() => {
  const storageKey = 'kk-analytics-consent';
  let choice = null;
  try { choice = localStorage.getItem(storageKey); } catch {}

  function startAnalytics() {
    if (document.getElementById('knock-knock-gtm')) return;
    window.dataLayer = window.dataLayer || [];
    function gtag() { window.dataLayer.push(arguments); }
    gtag('consent', 'default', {
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied'
    });
    window.dataLayer.push({'gtm.start': Date.now(), event: 'gtm.js'});
    const script = document.createElement('script');
    script.id = 'knock-knock-gtm';
    script.async = true;
    script.src = 'https://www.googletagmanager.com/gtm.js?id=GTM-W87QN57P';
    document.head.append(script);
  }

  function clearAnalyticsCookies() {
    const domains = location.hostname.split('.');
    const paths = ['/', location.pathname];
    for (const cookie of document.cookie.split(';')) {
      const name = cookie.trim().split('=')[0];
      if (!/^_ga(?:_|$)/.test(name)) continue;
      for (const path of paths) {
        document.cookie = name + '=; Max-Age=0; path=' + path + '; SameSite=Lax';
        for (let i = 0; i < domains.length - 1; i++) {
          document.cookie = name + '=; Max-Age=0; path=' + path + '; domain=.' + domains.slice(i).join('.') + '; SameSite=Lax';
        }
      }
    }
  }

  const banner = document.createElement('section');
  banner.className = 'cookie-banner';
  banner.setAttribute('aria-label', 'Cookie choices');
  banner.hidden = true;
  banner.innerHTML = '<div><h2>Your cookie choices</h2><p>With your permission, we use Google Analytics to understand how people use our site. <a href="cookies.html">Cookie information</a></p></div><div class="cookie-actions"><button type="button" data-reject>Reject analytics</button><button type="button" data-accept>Accept analytics</button></div>';
  document.body.append(banner);

  function choose(value) {
    const wasAllowed = choice === 'accepted';
    choice = value;
    try { localStorage.setItem(storageKey, value); } catch {}
    banner.hidden = true;
    if (value === 'accepted') startAnalytics();
    else {
      clearAnalyticsCookies();
      if (wasAllowed || document.getElementById('knock-knock-gtm')) location.reload();
    }
  }

  banner.querySelector('[data-accept]').addEventListener('click', () => choose('accepted'));
  banner.querySelector('[data-reject]').addEventListener('click', () => choose('rejected'));
  document.querySelectorAll('[data-cookie-settings]').forEach(button => {
    button.addEventListener('click', () => {
      banner.hidden = false;
      banner.querySelector('[data-reject]').focus();
    });
  });

  if (choice === 'accepted') startAnalytics();
  else if (choice !== 'rejected') banner.hidden = false;
})();
