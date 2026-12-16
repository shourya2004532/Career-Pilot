import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { mockApi, renderApp } from './render';

const job = { id: 'j1', title: 'Backend Engineer', company: 'Acme', location: 'Pune', workMode: 'REMOTE', url: 'https://acme.example/1', match: { score: 82 } };
const application = (o: object = {}) => ({
  id: 'a1', status: 'READY_TO_APPLY', nextStatuses: ['APPLIED', 'WITHDRAWN'], notes: null, appliedAt: null, updatedAt: new Date().toISOString(), reviewReasons: [], job, resumeVersion: null, applicationUrl: 'https://acme.example/1', coverLetter: 'Hello',
  coverLetterBy: 'AI', preparedAt: '2026-12-01T00:00:00Z', followUpDraft: null, source: 'MANUAL', history: [], questions: [], attempts: [], emails: [], events: [], automation: { fillBlockedBy: [], submitBlockedBy: [] }, ...o,
});
const details = (o: object = {}) => ({ 'GET /applications/a1': { body: application(o) }, 'GET /resumes': { body: [] } });

describe('login', () => {
  it('shows email, password and login, and no way to register', async () => {
    mockApi({ 'GET /auth/me': { status: 401 }, 'POST /auth/refresh': { status: 401 } });
    renderApp('/jobs');
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(document.body.textContent).not.toMatch(/sign ?up|register|create (an )?account/i);
  });
  it('checks the fields before sending, and shows the server’s reason', async () => {
    const calls = mockApi({ 'GET /auth/me': { status: 401 }, 'POST /auth/refresh': { status: 401 }, 'POST /auth/login': { status: 401, body: { code: 'LOGIN_FAILED', message: 'The email or password is not correct.' } } });
    renderApp('/login');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Enter your email address')).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/auth/login')).toBe(false);
    await user.type(screen.getByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not correct');
  });
});

describe('session', () => {
  it('refreshes once for several requests and repeats them', async () => {
    let fresh = false;
    const calls = mockApi({
      'GET /auth/me': () => (fresh ? { body: { email: 'me@example.com' } } : { status: 401 }), 'GET /notifications': () => (fresh ? { body: { items: [], unread: 0 } } : { status: 401 }),
      'POST /auth/refresh': () => { fresh = true; return { body: {} }; }, 'GET /jobs': { body: { items: [], total: 0, page: 1, pageSize: 25 } },
    });
    renderApp('/jobs');
    expect(await screen.findByText('No jobs yet')).toBeInTheDocument();
    expect(calls.filter((c) => c.path === '/auth/refresh')).toHaveLength(1);
  });
});

describe('states', () => {
  it('explains a failure and can try again', async () => {
    let works = false;
    mockApi({ 'GET /job-sources': { body: {} }, 'GET /jobs': () => (works ? { body: { items: [], total: 0, page: 1, pageSize: 25 } } : { status: 400, body: { code: 'X', message: 'The filter is wrong.' } }) });
    renderApp('/jobs');
    expect(await screen.findByRole('alert')).toHaveTextContent('The filter is wrong.');
    works = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No jobs yet')).toBeInTheDocument();
  });
  it('says that Gmail waits for setup instead of showing a dead button', async () => {
    mockApi({ 'GET /email/accounts': { body: { configured: false, accounts: [] } }, 'GET /email/events': { body: { items: [], total: 0, page: 1, pageSize: 25, needsReview: 0 } } });
    renderApp('/email');
    expect(await screen.findByText(/waiting for setup/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Connect Gmail/ })).not.toBeInTheDocument();
  });
});

describe('tracker', () => {
  it('moves an application from the keyboard on the board', async () => {
    const calls = mockApi({ 'GET /applications': { body: { items: [application()], total: 1, page: 1, pageSize: 500 } }, 'POST /applications/a1/status': { body: {} } });
    renderApp('/applications');
    const column = await screen.findByRole('region', { name: /^Ready to apply, 1/ });
    await userEvent.selectOptions(within(column).getByRole('combobox'), 'APPLIED');
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ status: 'APPLIED' }));
  });
  it('asks for a reason when the change is a correction', async () => {
    const calls = mockApi({ ...details({ status: 'REJECTED', nextStatuses: [] }), 'POST /applications/a1/status': { body: {} } });
    renderApp('/applications/a1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Change status' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('New status'), 'INTERVIEW');
    await user.type(within(dialog).getByLabelText(/Why is the current status wrong/), 'Wrong email');
    await user.click(within(dialog).getByRole('button', { name: 'Change status' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ status: 'INTERVIEW', note: 'Wrong email', correction: true }));
  });
});

describe('sending an application', () => {
  it('needs the confirmation box first', async () => {
    const calls = mockApi({ ...details(), 'POST /applications/a1/run': { body: { taskId: 't1' } }, 'GET /tasks/t1': { body: { id: 't1', status: 'COMPLETED', result: { result: 'VERIFIED' } } }, 'GET /dashboard': { body: {} } });
    renderApp('/applications/a1');
    const send = await screen.findByRole('button', { name: 'Send application' });
    expect(send).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /I checked the answers/ }));
    await userEvent.click(send);
    await waitFor(() => expect(calls.find((c) => c.path === '/applications/a1/run')?.body).toEqual({ action: 'submit', confirmed: true }));
    expect(await screen.findByText('Sent, and the site confirmed it')).toBeInTheDocument();
  });
  it('lists every reason when it is not possible', async () => {
    mockApi(details({ automation: { fillBlockedBy: ['Manual mode'], submitBlockedBy: ['Manual mode', 'No resume is selected.'] } }));
    renderApp('/applications/a1');
    expect(await screen.findByText('No resume is selected.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send application' })).not.toBeInTheDocument();
  });
  it('asks the user about an uncertain attempt', async () => {
    const attempt = { id: 'x1', status: 'UNCERTAIN', startedAt: '2026-12-01T00:00:00Z', finishedAt: null, finalUrl: null, evidenceText: null, error: null, hasScreenshot: false };
    const calls = mockApi({ ...details({ attempts: [attempt] }), 'POST /applications/a1/attempts/x1/resolve': { status: 204 } });
    renderApp('/applications/a1');
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, it was received' }));
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({ submitted: true }));
  });
});

describe('preferences', () => {
  it('does not save weights that do not add up to 100', async () => {
    mockApi({ 'GET /preferences': { body: { roles: [], keywords: [], locations: [], weightSkills: 35, weightExperience: 25, weightRole: 20, weightLocation: 10, weightSalary: 10, minMatchScore: 60, aiMatchThreshold: 50 } } });
    renderApp('/preferences?tab=matching');
    const skills = await screen.findByLabelText('Skills %');
    await userEvent.clear(skills);
    await userEvent.type(skills, '50');
    expect(screen.getByRole('alert')).toHaveTextContent('must add up to 100');
    expect(screen.getByRole('button', { name: 'Save preferences' })).toBeDisabled();
  });
});
