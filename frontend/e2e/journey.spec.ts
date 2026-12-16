import { expect, type Page, test } from '@playwright/test';
import { makePdf } from '../../backend/test/helpers/files.js';

// One user's journey, in order. Each step builds on the one before.
test.describe.configure({ mode: 'serial' });

const portal = () => process.env.PORTAL_URL!;
let page: Page;
const problems: string[] = [];

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
});
test.afterAll(async () => {
  expect(problems).toEqual([]);
  await page.close();
});

const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
const go = async (name: string) => { await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click(); await expect(page.getByRole('heading', { level: 1, name })).toBeVisible(); };

test('login: wrong, then right', async () => {
  await page.goto('/applications');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText(/sign up|register/i)).toHaveCount(0);
  await page.getByLabel('Email').fill('asha@example.com');
  await page.getByLabel('Password').fill('wrong password');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page.getByRole('alert')).toContainText('not correct');
  await shot('01-login');
  await page.getByLabel('Password').fill('correct horse battery 9');
  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(page).toHaveURL(/\/applications$/);
  const cookies = await page.context().cookies();
  expect(cookies.filter((c) => c.name.startsWith('cp_')).every((c) => c.httpOnly)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toMatch(/token|eyJ/i);
});

test('registration is refused', async () => {
  const r = await page.request.post('/api/auth/register', { data: { email: 'x@example.com', password: 'correct horse battery 9' } });
  expect(r.status()).toBe(403);
});

test('resume upload, reading and import', async () => {
  await go('Resumes');
  await page.locator('input[type=file]').first().setInputFiles({ name: 'asha-rao.pdf', mimeType: 'application/pdf', buffer: await makePdf() });
  await expect(page.getByText('asha-rao.pdf')).toBeVisible();
  await page.getByRole('button', { name: 'Open' }).click();
  await page.getByRole('tab', { name: 'What was read' }).click();
  await expect(page.getByText('Backend Engineer, Initrode')).toBeVisible();
  await shot('02-resume');
  await page.getByRole('button', { name: 'Add to profile' }).click();
  await expect(page.getByText(/Added to your profile/)).toBeVisible();
  await page.keyboard.press('Escape');
});

test('profile setup', async () => {
  await go('Profile');
  await expect(page.getByLabel('Phone')).toHaveValue(/98765/);
  await page.getByLabel('Location', { exact: true }).fill('Bengaluru');
  await page.getByLabel('Years of experience').fill('3');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();
  await page.getByRole('tab', { name: /Projects/ }).click();
  await page.getByRole('button', { name: 'Add project' }).click();
  await page.getByLabel('Name').fill('Ledger');
  await page.getByLabel('What it is').fill('A small accounting tool');
  await page.getByRole('button', { name: 'Save project' }).click();
  await expect(page.getByText('A small accounting tool')).toBeVisible();
  await page.getByRole('tab', { name: 'Personal' }).click();
  await page.reload();
  await expect(page.getByLabel('Location', { exact: true })).toHaveValue('Bengaluru');
  await shot('03-profile');
});

test('preferences and a job source', async () => {
  await go('Preferences');
  const roles = page.getByLabel('Roles');
  await roles.fill('Backend engineer');
  await roles.press('Enter');
  const keywords = page.getByLabel('Keywords');
  await keywords.fill('Node.js');
  await keywords.press('Enter');
  const places = page.getByLabel('Locations');
  await places.fill('Bangalore, Remote');
  await places.press('Enter');
  await page.getByLabel(/Lowest yearly salary/).fill('1200000');
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved')).toBeVisible();
  await page.getByRole('tab', { name: 'Job sources' }).click();
  await expect(page.getByText('Its User Agreement prohibits bots')).toBeVisible();
  for (const [kind, name, path] of [['CAREER_PAGE', 'Acme', '/careers'], ['RSS', 'Remote feed', '/feed.xml']] as const) {
    await page.getByLabel('Kind').selectOption(kind);
    await page.getByLabel('Company or site name').fill(name);
    await page.getByLabel(/Page address|Feed address/).fill(portal() + path);
    await page.getByRole('button', { name: 'Add source' }).click();
    await expect(page.getByRole('switch', { name: `Search ${name}` })).toBeVisible();
  }
  await shot('04-sources');
});

test('job discovery and matching', async () => {
  await go('Jobs');
  await page.getByRole('button', { name: 'Search now' }).click();
  await expect(page.getByText(/Search finished: 2 new of 4 jobs/)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('2 jobs', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Backend Engineer/ }).click();
  await expect(page.getByRole('heading', { name: /Why it scores \d+/ })).toBeVisible();
  await expect(page.getByText('The work is close to what you do now.')).toBeVisible();
  await expect(page.getByText('You already build APIs with Node.js')).toBeVisible();
  await shot('05-job');
});

test('application tracking with an approved submission', async () => {
  // The posting links to its own page. The form lives at /apply, as on a real employer's site.
  await page.getByRole('button', { name: 'Back to the list' }).click();
  await page.getByRole('button', { name: /Senior Node.js Developer/ }).click();
  await page.getByRole('button', { name: 'Save to tracker' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Senior Node.js Developer' })).toBeVisible();
  await page.getByLabel('Only for you').fill('Found through the feed');
  await page.getByRole('button', { name: 'Save notes' }).click();
  await expect(page.getByText('Notes saved')).toBeVisible();

  await page.goto('/preferences?tab=automation');
  await page.getByRole('radio', { name: /Assisted/ }).check();
  await page.getByRole('button', { name: 'Save mode' }).click();
  await expect(page.getByText('Mode saved')).toBeVisible();
  await page.getByLabel('Site', { exact: true }).fill('www.linkedin.com');
  await page.getByLabel('CareerPilot may').selectOption('SUBMIT');
  await page.getByLabel('Why this is permitted').fill('Test portal');
  await page.getByLabel(/I checked the site/).check();
  await page.getByRole('button', { name: 'Allow site' }).click();
  await expect(page.getByText(/LinkedIn cannot be automated/)).toBeVisible();
  await page.getByLabel('Site', { exact: true }).fill(new URL(portal()).host);
  await page.getByRole('button', { name: 'Allow site' }).click();
  await expect(page.getByText('Fill and send', { exact: true })).toBeVisible();
  await shot('06-automation');

  await go('Applications');
  await shot('07-board');
  await page.getByRole('link', { name: /Senior Node.js Developer/ }).click();
  await page.getByRole('button', { name: 'Prepare application' }).click();
  await expect(page.getByText('Your review is needed').first()).toBeVisible({ timeout: 40_000 });
  await page.getByLabel(/expected salary/).fill('1800000');
  await page.getByLabel(/legally authorized/).selectOption('Yes');
  await shot('08-review');
  await page.getByRole('button', { name: 'Save answers' }).click();
  await page.getByRole('checkbox', { name: /I checked the answers/ }).check();
  await page.getByRole('button', { name: 'Send application' }).click();
  await expect(page.getByText('Sent and confirmed')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole('blockquote')).toContainText('Thank you for applying');
  await page.getByRole('button', { name: 'See picture' }).click();
  await expect(page.getByAltText('The application form as CareerPilot saw it')).toBeVisible();
  await page.keyboard.press('Escape');
  await shot('09-sent');
  await go('Applications');
  await page.getByRole('button', { name: 'Table' }).click();
  await expect(page.getByRole('row', { name: /Senior Node.js Developer/ })).toContainText('Applied');
});

test('calendar', async () => {
  await go('Calendar');
  await page.getByRole('button', { name: 'Add event', exact: true }).click();
  await page.getByLabel('Title').fill('Phone interview');
  await page.getByLabel('Application').selectOption({ label: 'Senior Node.js Developer, Globex' });
  await page.getByLabel('Round').fill('First round');
  await page.getByRole('button', { name: 'Save event' }).click();
  await page.getByRole('button', { name: /Phone interview/ }).click();
  await expect(page.getByText('First round')).toBeVisible();
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByText('Marked as completed')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Week' }).click();
  await expect(page.getByRole('button', { name: /Phone interview/ })).toBeVisible();
  await page.getByRole('button', { name: 'Month' }).click();
  await shot('10-calendar');
});

test('dashboard, AI activity, email and settings', async () => {
  await go('Dashboard');
  await expect(page.getByRole('link', { name: /Applied\s*1/ })).toBeVisible();
  await page.getByRole('button', { name: /Notifications/ }).click();
  await expect(page.getByText(/Application sent/)).toBeVisible();
  await page.keyboard.press('Escape');
  await shot('11-dashboard');
  await go('AI activity');
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('The model answered')).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Job match' }).first()).toBeVisible();
  await shot('12-ai');
  await go('Email');
  await expect(page.getByText(/waiting for setup/)).toBeVisible();
  await go('Settings');
  await page.getByRole('tab', { name: 'Integrations' }).click();
  await expect(page.getByText('Remove the bootstrap secret')).toBeVisible();
  await shot('13-settings');
});

test('works on a phone without sideways scrolling', async () => {
  await page.setViewportSize({ width: 375, height: 740 });
  for (const path of ['/', '/jobs', '/applications', '/calendar', '/profile', '/resumes', '/preferences', '/preferences?tab=automation', '/ai', '/email', '/settings']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), path).toBeLessThanOrEqual(0);
    await shot(`phone-${path.replace(/\W/g, '') || 'home'}`);
  }
  await page.setViewportSize({ width: 1366, height: 850 });
});

test('logout ends the session', async () => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect((await page.request.get('/api/profile')).status()).toBe(401);
});
