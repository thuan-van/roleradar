import { expect, test } from "vitest";

import { clientIp } from "./client-ip";

const VERCEL = { VERCEL: "1" };
const PROXY = { TRUSTED_IP_HEADER: "x-forwarded-for" };

const forwarded = (value: string) => clientIp(new Headers({ "x-forwarded-for": value }), PROXY);

test("on Vercel only x-real-ip counts", () => {
  const headers = new Headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "1.2.3.4" });
  expect(clientIp(headers, VERCEL)).toBe("1.2.3.4");
  expect(clientIp(headers, { ...VERCEL, ...PROXY })).toBe("1.2.3.4");
});

test("elsewhere no header counts unless it's named", () => {
  const headers = new Headers({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6" });
  for (const value of [undefined, "", " "]) {
    expect(clientIp(headers, { TRUSTED_IP_HEADER: value })).toBe("unknown");
  }
  expect(clientIp(headers, PROXY)).toBe("6.6.6.6");
});

test("in a list, only the address our proxy added counts", () => {
  expect(forwarded("6.6.6.6, 7.7.7.7, 1.2.3.4")).toBe("1.2.3.4");
  expect(forwarded("1.2.3.4, nonsense")).toBe("unknown");
});

test("IPv6 addresses are grouped by network", () => {
  expect(forwarded("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
  expect(forwarded("2001:0DB8:1:2::9")).toBe("2001:db8:1:2::/64");
  expect(forwarded("2001:db8:1:3::9")).toBe("2001:db8:1:3::/64");
  expect(forwarded("2001:db8::9")).toBe("2001:db8:0:0::/64");
  expect(forwarded("::1")).toBe("0:0:0:0::/64");
  expect(forwarded("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
});

test("an IPv4 address in IPv6 form is the same visitor", () => {
  expect(forwarded("::ffff:1.2.3.4")).toBe("1.2.3.4");
  expect(forwarded("::ffff:c0a8:1")).toBe("192.168.0.1");
});

test.each(["", "nonsense", "1.2.3", "1.2.3.4:80", "999.1.1.1", "1.2.3.4,"])(
  "%j is not an address",
  (value) => {
    expect(forwarded(value)).toBe("unknown");
  },
);

test("a missing header is not an address", () => {
  expect(clientIp(new Headers(), VERCEL)).toBe("unknown");
});
