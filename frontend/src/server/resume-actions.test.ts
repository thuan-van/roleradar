import { beforeEach, expect, test, vi } from "vitest";

import {
  MAX_RESUMES,
  MAX_UPLOAD_BYTES,
  TOO_LARGE,
  TOO_MANY_UPLOADS_DAY,
  TOO_MANY_UPLOADS_HOUR,
  UNAVAILABLE,
} from "@/lib/resumes/upload";

import { backendFetch, wakeBackend } from "./backend-client";
import { refundUploadAttempt, takeUploadAttempt } from "./rate-limit";
import { uploadResumeAction } from "./resume-actions";
import { countResumes, createResume } from "./resumes";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("./current-user", () => ({ requireEditor: async () => ({ id: "ada" }) }));
vi.mock("./backend-client", () => ({ backendFetch: vi.fn(), wakeBackend: vi.fn() }));
vi.mock("./rate-limit", () => ({ refundUploadAttempt: vi.fn(), takeUploadAttempt: vi.fn() }));
vi.mock("./resumes", () => ({
  activateResume: vi.fn(),
  countResumes: vi.fn(),
  createResume: vi.fn(),
  deleteResume: vi.fn(),
}));

function upload(contents: BlobPart | null = "%PDF") {
  const form = new FormData();
  if (contents !== null) form.set("file", new File([contents], "cv.pdf"));
  return uploadResumeAction(form);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(countResumes).mockResolvedValue(0);
  vi.mocked(takeUploadAttempt).mockResolvedValue("allowed");
  vi.mocked(wakeBackend).mockResolvedValue(true);
  vi.mocked(backendFetch).mockImplementation(async () => Response.json({ text: "Python" }));
  vi.mocked(createResume).mockResolvedValue("resume-1");
});

test("an upload takes one attempt and is saved", async () => {
  expect(await upload()).toEqual({});
  expect(vi.mocked(takeUploadAttempt).mock.calls).toEqual([["ada"]]);
  expect(createResume).toHaveBeenCalledWith("ada", { fileName: "cv.pdf", rawText: "Python" });
  expect(refundUploadAttempt).not.toHaveBeenCalled();
});

test.each([
  ["hour", TOO_MANY_UPLOADS_HOUR],
  ["day", TOO_MANY_UPLOADS_DAY],
] as const)("over the limit for the %s, FastAPI is never contacted", async (limit, error) => {
  vi.mocked(takeUploadAttempt).mockResolvedValue(limit);
  expect(await upload()).toEqual({ error });
  expect(wakeBackend).not.toHaveBeenCalled();
  expect(backendFetch).not.toHaveBeenCalled();
  expect(refundUploadAttempt).not.toHaveBeenCalled();
});

test("an upload is refused if the limit can't be checked", async () => {
  vi.mocked(takeUploadAttempt).mockRejectedValue(new Error("no database"));
  expect((await upload()).error).toContain("Something went wrong");
  expect(wakeBackend).not.toHaveBeenCalled();
});

test("uploads refused without needing FastAPI don't count", async () => {
  expect((await upload(null)).error).toBe("Choose a PDF to upload.");
  expect((await upload(new Uint8Array(MAX_UPLOAD_BYTES + 1))).error).toBe(TOO_LARGE);
  vi.mocked(countResumes).mockResolvedValue(MAX_RESUMES);
  expect((await upload()).error).toContain(`up to ${MAX_RESUMES} resumes`);
  expect(takeUploadAttempt).not.toHaveBeenCalled();
});

test("the attempt is given back if FastAPI never wakes", async () => {
  vi.mocked(wakeBackend).mockResolvedValue(false);
  expect(await upload()).toEqual({ error: UNAVAILABLE });
  expect(vi.mocked(refundUploadAttempt).mock.calls).toEqual([["ada"]]);
  expect(backendFetch).not.toHaveBeenCalled();
});

test("once the file was sent, a failure still counts", async () => {
  vi.mocked(backendFetch).mockResolvedValueOnce(
    Response.json({ detail: { code: "not_pdf" } }, { status: 415 }),
  );
  expect((await upload()).error).toBe("That file isn't a PDF.");

  vi.mocked(backendFetch).mockRejectedValueOnce(new DOMException("", "TimeoutError"));
  expect((await upload()).error).toBe(UNAVAILABLE);

  vi.mocked(createResume).mockRejectedValueOnce(new Error("no database"));
  expect((await upload()).error).toContain("Something went wrong");

  expect(takeUploadAttempt).toHaveBeenCalledTimes(3);
  expect(refundUploadAttempt).not.toHaveBeenCalled();
});
