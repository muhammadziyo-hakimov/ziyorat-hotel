/* Runs before the page paints: decides whether to show the opening gates and the page-change veil. */
(function (root) {
  var c = root.classList;
  c.add('js');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    if (reduce || sessionStorage.getItem('zl-gate')) c.add('gate-off');
    else sessionStorage.setItem('zl-gate', '1');
    if (sessionStorage.getItem('zl-veil')) { c.add('veil-in'); sessionStorage.removeItem('zl-veil'); }
  } catch (e) { c.add('gate-off'); }
  if (reduce) c.add('reduced');
})(document.documentElement);
