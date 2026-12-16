import { randomInt } from "node:crypto";

import { test as base } from "@playwright/test";

/** An address no other test uses, so tests don't use up each other's login and sign-up limits. */
export const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

/** Playwright's `test`, where each test has its own IP address. Use this one in every spec. */
export const test = base.extend({
  // Also applies to `request` and to contexts made with browser.newContext().
  extraHTTPHeaders: async ({}, provide) => {
    await provide({ "x-real-ip": randomIp() });
  },
});
