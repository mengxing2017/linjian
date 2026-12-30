import { it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createClient } from "../src/http/client";
import { createSchoolsClient } from "../src/modules/schools";
import type { SchoolRecommendationInput, OnboardingSchoolRecommendationInput } from '../src/modules/schools';
const fixture = (s: string) =>
  JSON.parse(
    readFileSync(new URL(`../fixtures/${s}.json`, import.meta.url), "utf8"),
  );
it('posts locations in JSON:API bodies and keeps private school data out of recommendation fixtures', async () => {
  const transport = vi.fn().mockResolvedValue({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('school-recommendations') });
  const api = createSchoolsClient(createClient(transport));
  const signal = { aborted: false, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  const result = await api.recommendations(fixture('school-recommendation-input').data.attributes as SchoolRecommendationInput, signal);
  expect(result.items[0].distance_m).toBe(120.5);
  expect(result.items[0]).not.toHaveProperty('config');
  expect(result.items[0]).not.toHaveProperty('logo_asset_id');
  expect(JSON.parse(transport.mock.calls[0][0].body)).toEqual(fixture('school-recommendation-input'));
  expect(transport.mock.calls[0][0]).toMatchObject({ path: '/api/v1/school-recommendations', method: 'POST', signal });
  await api.onboardingRecommendations(fixture('onboarding-school-recommendation-input').data.attributes as OnboardingSchoolRecommendationInput);
  expect(JSON.parse(transport.mock.calls[1][0].body)).toEqual(fixture('onboarding-school-recommendation-input'));
  expect(transport.mock.calls[1][0].path).toBe('/api/v1/onboarding/school-recommendations');
  transport.mockResolvedValueOnce({ status: 200, headers: { 'content-type': 'application/vnd.api+json' }, body: fixture('school-recommendations-empty') });
  expect((await api.recommendations(fixture('school-recommendation-input').data.attributes)).items).toEqual([]);
});
it("uses complete school profiles and strict input wire fixtures", async () => {
  const transport = vi
    .fn()
    .mockResolvedValue({
      status: 200,
      headers: { "content-type": "application/vnd.api+json" },
      body: fixture("school-profile"),
    });
  const api = createSchoolsClient(createClient(transport)),
    profile = await api.detail("s");
  expect(profile.status).toBe("normal");
  expect(profile).not.toHaveProperty("active");
  await api.update("s", fixture("school-profile-input").data.attributes);
  expect(JSON.parse(transport.mock.calls[1][0].body)).toEqual(
    fixture("school-profile-input"),
  );
  await api.create(fixture('school-profile-create-input').data.attributes);
  expect(JSON.parse(transport.mock.calls[2][0].body)).toEqual(fixture('school-profile-create-input'));
  await api.update('s', { revision: 1, short_name: '新简称' });
  expect(JSON.parse(transport.mock.calls[3][0].body).data.attributes).toEqual({ revision: 1, short_name: '新简称' });
});
it("preserves school directory pagination and encodes search without school management data", async () => {
  const transport = vi
    .fn()
    .mockResolvedValue({
      status: 200,
      headers: { "content-type": "application/vnd.api+json" },
      body: {
        data: [],
        meta: { page: { number: 2, size: 30, has_more: true } },
      },
    });
  const result = await createSchoolsClient(createClient(transport)).directory({
    page: 2,
    search: "名称 &",
    city: "广州",
  });
  expect(result.page?.has_more).toBe(true);
  expect(transport.mock.calls[0][0].path).toContain(
    "search=%E5%90%8D%E7%A7%B0%20%26",
  );
});

it('passes cancellation and priority through the school branding binary download', async () => {
  const requestBinary = vi.fn().mockResolvedValue(new ArrayBuffer(1))
  const api = createSchoolsClient({ requestBinary, requestResource: vi.fn(), requestCollection: vi.fn() })
  const signal = { aborted: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  await api.branding('school', 'logo', signal, 'interaction')
  expect(requestBinary).toHaveBeenCalledWith('/api/v1/school-directory/school/branding/logo', signal, 'interaction')
})
