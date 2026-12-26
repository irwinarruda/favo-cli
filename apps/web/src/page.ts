const YearInSeconds = 31_536_000;
const CopiedMs = 2_000;

const root = document.documentElement;
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const themeButtons = document.querySelectorAll<HTMLButtonElement>('[data-choose-theme]');
const copied = document.querySelector('[data-copied]')!;
const browserColors = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
const copyButtons = document.querySelectorAll<HTMLButtonElement>('[data-copy]');
const tabs = [...document.querySelectorAll<HTMLAnchorElement>('nav a[href^="#"]')];
const footer = document.querySelector('footer')!;
const reached = new Set<Element>();
let resetTimer: ReturnType<typeof setTimeout> | undefined;

function showTheme() {
  const active = root.dataset.theme ?? (systemTheme.matches ? 'dark' : 'light');
  for (const button of themeButtons) button.ariaPressed = String(button.dataset.chooseTheme === active);
  const page = getComputedStyle(document.body).backgroundColor;
  for (const browserColor of browserColors) browserColor.content = page;
}

function chooseTheme(theme: string) {
  root.dataset.theme = theme;
  document.cookie = `theme=${theme}; path=/; max-age=${YearInSeconds}; samesite=lax`;
  showTheme();
}

async function copyCommand(button: HTMLButtonElement) {
  const command = button.parentElement!.querySelector('code')!;
  resetCopies();
  try {
    await navigator.clipboard.writeText(command.textContent);
    button.dataset.done = '';
    button.textContent = 'Copied';
    copied.textContent = 'Copied';
  } catch {
    getSelection()?.selectAllChildren(command);
    button.textContent = 'Selected';
    copied.textContent = 'Could not copy. The command is selected, so you can copy it yourself.';
  }
  clearTimeout(resetTimer);
  resetTimer = setTimeout(resetCopies, CopiedMs);
}

function resetCopies() {
  for (const button of copyButtons) {
    delete button.dataset.done;
    button.textContent = 'Copy';
  }
  copied.textContent = '';
}

function trackReached(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting } of entries) {
    if (isIntersecting) reached.add(target);
    else reached.delete(target);
  }
  markTab();
}

function markTab() {
  const reading = tabs.findIndex(({ hash }) => reached.has(document.querySelector(hash)!));
  const chosenAtEnd = tabs.slice(reading).find(({ hash }) => hash === location.hash) ?? tabs.at(-1);
  const current = reached.has(footer) ? chosenAtEnd : tabs[reading];
  for (const tab of tabs) {
    if (tab === current) tab.setAttribute('aria-current', 'location');
    else tab.removeAttribute('aria-current');
  }
}

for (const button of themeButtons) button.addEventListener('click', () => chooseTheme(button.dataset.chooseTheme!));
for (const button of copyButtons) button.addEventListener('click', () => copyCommand(button));
systemTheme.addEventListener('change', showTheme);
showTheme();

const sections = new IntersectionObserver(trackReached, { rootMargin: '-30% 0px -70% 0px' });
for (const { hash } of tabs) sections.observe(document.querySelector(hash)!);
new IntersectionObserver(trackReached, { threshold: 0.9 }).observe(footer);
addEventListener('hashchange', markTab);

if (navigator.userAgent.includes('Windows')) document.querySelector<HTMLInputElement>('#with-windows')!.checked = true;
