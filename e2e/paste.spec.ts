import { expect, test } from '@playwright/test';
import { signUp } from './helpers';
import { makePdf, SAMPLE_CV_LINES } from '../tests/support/make-pdf';

const JOB_POST = `We are looking for a Senior Backend Engineer to join our platform team in Tel Aviv.
Requirements: 5 years of backend development, strong Node.js and TypeScript, PostgreSQL, Docker and AWS.
You will design APIs, own services in production and work closely with product and data teams.`;

test('signed-out visitors cannot open the paste tab', async ({ page }) => {
  await page.goto('/paste');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fpaste$/);
});

test('paste a job description, then tailor a CV to it', async ({ page }) => {
  test.slow();
  await signUp(page, 'Paste Tester', 'paste');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Paste a job' }).click();

  // Too short: refused with a reason, and the text stays.
  const text = page.getByLabel('Job description');
  await text.fill('Backend developer wanted');
  await page.getByRole('button', { name: 'Tailor my CV' }).click();
  await expect(page.getByText('That description is too short')).toBeVisible();
  await expect(text).toHaveValue('Backend developer wanted');

  await text.fill(JOB_POST);
  await page.getByLabel('Job title (optional)').fill('Senior Backend Engineer');
  await page.getByLabel('Company (optional)').fill('Acme Cloud');
  await page.getByRole('button', { name: 'Tailor my CV' }).click();

  await expect(page).toHaveURL(/\/jobs\/[^/?]+\?tailor=1$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Senior Backend Engineer' })).toBeVisible();
  const upload = page.getByTestId('cv-needed').getByLabel('Upload your CV (PDF or Word)');
  await expect(upload).toBeEnabled();
  await upload.setInputFiles({ name: 'Dana Levi CV.pdf', mimeType: 'application/pdf', buffer: Buffer.from(makePdf([SAMPLE_CV_LINES])) });
  await expect(page.getByRole('region', { name: 'Tailored CV' })).toBeVisible({ timeout: 30_000 });
});
