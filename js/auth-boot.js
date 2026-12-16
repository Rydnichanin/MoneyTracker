// Early, same-origin feedback for every login control before the Firebase module initializes.
(() => {
  function status(message) {
    const target = document.getElementById('loginError') || document.getElementById('status');
    if (target) target.textContent = message;
  }
  let timedOut = false;
  const waiting = () => status(timedOut
    ? 'Не удалось загрузить вход. Проверьте интернет и обновите страницу. Данные не удалены.'
    : 'Вход ещё загружается. Подождите несколько секунд.');
  for (const name of ['setAuthMode','submitEmailAuth','resetPassword','fbSignIn','togglePasswordVisibility','doLogin']) {
    if (typeof window[name] !== 'function') window[name] = waiting;
  }
  const currentIsWaiting = () => document.getElementById('loginBtn')
    ? window.doLogin === waiting
    : window.submitEmailAuth === waiting;
  function missing() {
    if (!currentIsWaiting()) return;
    timedOut = true;
    waiting();
  }
  // Capture failed primary module scripts, and cover stalls that have no immediate error.
  window.addEventListener('error', event => {
    if (event.target?.tagName === 'SCRIPT' && event.target?.type === 'module') missing();
  }, true);
  setTimeout(missing, 12000);
})();
