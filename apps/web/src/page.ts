const YearInSeconds = 31_536_000;
const CopiedMs = 2_000;

const root = document.documentElement;
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const themeButtons = document.querySelectorAll<HTMLButtonElement>('[data-choose-theme]');
const copied = document.querySelector('[data-copied]')!;
const browserColors = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
const resetTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>();
const tabs = document.querySelectorAll<HTMLAnchorElement>('nav a[href^="#"]');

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
  clearTimeout(resetTimers.get(button));
  resetTimers.set(button, setTimeout(resetCopy, CopiedMs, button));
}

function resetCopy(button: HTMLButtonElement) {
  delete button.dataset.done;
  button.textContent = 'Copy';
  copied.textContent = '';
}

function markSection(entries: IntersectionObserverEntry[]) {
  for (const { target, isIntersecting } of entries) {
    const tab = [...tabs].find(({ hash }) => hash === `#${target.id}`);
    if (isIntersecting) tab?.setAttribute('aria-current', 'location');
    else tab?.removeAttribute('aria-current');
  }
}

for (const button of themeButtons) button.addEventListener('click', () => chooseTheme(button.dataset.chooseTheme!));
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-copy]')) {
  button.addEventListener('click', () => copyCommand(button));
}
systemTheme.addEventListener('change', showTheme);
showTheme();

const sections = new IntersectionObserver(markSection, { rootMargin: '-30% 0px -70% 0px' });
for (const { hash } of tabs) sections.observe(document.querySelector(hash)!);

if (navigator.userAgent.includes('Windows')) document.querySelector<HTMLInputElement>('#with-windows')!.checked = true;
