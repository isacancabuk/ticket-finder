import test from "node:test";
import assert from "node:assert/strict";
import axios from "axios";
import { TM_COOKIE_DOMAINS, TM_SIX_HOUR_DOMAINS } from "../../src/primary/utils/tmCookieStore.js";
import { verifyDomainCookieLive } from "../../src/primary/utils/tmCookieHarvester.js";

const SAMPLE_TMPT =
  "tmpt=1:CAISGJpGk4NHRnzewgs74ziqg2ZyWXZPliw08xiV7J_YBiIvPi6VlkmKLAMdh5AP-GXShf4vxB3f41E6EnS4Vmw8s89ilib7siwh71ZpahcmdVw";

test("DK, CZ, AE, FI ve AU otomatik Primary cookie store ve 6 saatlik harvester listelerine dahil", () => {
  for (const domain of ["DK", "CZ", "AE", "FI", "AU"]) {
    assert.ok(TM_COOKIE_DOMAINS.includes(domain), `${domain} TM_COOKIE_DOMAINS içinde olmalı`);
    assert.ok(TM_SIX_HOUR_DOMAINS.includes(domain), `${domain} TM_SIX_HOUR_DOMAINS içinde olmalı`);
  }
});

test("DK, CZ, AE, FI ve AU canlı doğrulama doğru API uç noktalarına istek atar", async (t) => {
  const original = axios.defaults.adapter;
  const calls = [];
  axios.defaults.adapter = async (config) => {
    calls.push(config.url);
    if (config.url.includes("/api/quickpicks/")) {
      return { status: 200, statusText: "", headers: {}, config, data: { total: 10, picks: [] } };
    }
    return { status: 200, statusText: "", headers: {}, config, data: { groups: [] } };
  };
  t.after(() => {
    axios.defaults.adapter = original;
  });

  const dk = await verifyDomainCookieLive("DK", SAMPLE_TMPT);
  const cz = await verifyDomainCookieLive("CZ", SAMPLE_TMPT);
  const ae = await verifyDomainCookieLive("AE", SAMPLE_TMPT);
  const fi = await verifyDomainCookieLive("FI", SAMPLE_TMPT);
  const au = await verifyDomainCookieLive("AU", SAMPLE_TMPT);

  assert.equal(dk.ok, true);
  assert.equal(cz.ok, true);
  assert.equal(ae.ok, true);
  assert.equal(fi.ok, true);
  assert.equal(au.ok, true);

  assert.ok(calls.some((u) => u.includes("availability.ticketmaster.dk/api/v2/TM_DK/availability/")));
  assert.ok(calls.some((u) => u.includes("availability.ticketmaster.cz/api/v2/TM_CZ/availability/")));
  assert.ok(calls.some((u) => u.includes("availability.ticketmaster.ae/api/v2/TM_AE/availability/")));
  assert.ok(calls.some((u) => u.includes("availability.ticketmaster.fi/api/v2/TM_FI/availability/")));
  assert.ok(calls.some((u) => u.includes("www.ticketmaster.com.au/api/quickpicks/")));
});
