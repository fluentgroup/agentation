import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { PageFeedbackToolbarCSS } from "./index";
import * as timing from "../../utils/freeze-animations";
import { saveAnnotations, loadAnnotations } from "../../utils/storage";
import type { Annotation } from "../../types";

const root = () => within(document.querySelector("agentation-toolbar")!.shadowRoot! as unknown as HTMLElement);
const note = (id: string): Annotation => ({id,x:20,y:50,comment:`Keep ${id}`,element:"button",elementPath:"#target",timestamp:Date.now(),status:"pending"});
const response = (data: unknown) => Promise.resolve({ok:true,json:async()=>data});
const intervals: Array<() => unknown> = [];
class Source extends EventTarget {
  static instances: Source[] = [];
  static CLOSED = 2;
  readyState = 1;
  constructor(public url: string) { super(); Source.instances.push(this); }
  close() { this.readyState = 2; }
}
beforeEach(()=>{
  localStorage.clear();sessionStorage.clear();history.replaceState(null,"","/reconnect-test");
  intervals.length=0;Source.instances=[];
  vi.stubGlobal("EventSource",Source);
  vi.spyOn(HTMLCanvasElement.prototype,"getContext").mockReturnValue(null);
  vi.spyOn(timing,"originalSetInterval").mockImplementation((callback:any)=>{
    intervals.push(callback);return setInterval(()=>{},60000);
  });
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();history.replaceState(null,"","/");});

it.each(["edit", "delete"])("preserves a local %s while an existing session is loading", async (change) => {
  const original = note("loading-session");
  saveAnnotations("/reconnect-test", [original]);
  let finishJoin!: (value: unknown) => void;
  const joining = new Promise(resolve => { finishJoin = resolve; });
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (url.endsWith("/sessions/session") && !options?.method) return joining;
    return response({});
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("http://reconnect.test/sessions/session"));
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  fireEvent.click(root().getByRole("button", { name: /^Edit annotation 1:/ }));
  if (change === "edit") {
    fireEvent.change(root().getByDisplayValue(original.comment), { target: { value: "Keep the newer edit" } });
    fireEvent.click(root().getByRole("button", { name: "Save" }));
  } else {
    fireEvent.click(root().getByRole("button", { name: "Delete annotation" }));
  }
  const expected = change === "edit" ? ["Keep the newer edit"] : [];
  await waitFor(() => expect(loadAnnotations<Annotation>("/reconnect-test").map(a => a.comment)).toEqual(expected));
  await act(async () => finishJoin({ ok: true, json: async () => ({ id: "session", annotations: [original] }) }));
  await waitFor(() => expect(Source.instances.length).toBe(1));
  expect(loadAnnotations<Annotation>("/reconnect-test").map(a => a.comment)).toEqual(expected);
});

it.each(["periodic check", "stream reopen"])("removes missed resolutions on %s while preserving other feedback",async(trigger)=>{
  let remote=[note("resolved-later"),note("still-pending")];
  saveAnnotations("/reconnect-test",remote);
  vi.stubGlobal("fetch",vi.fn((url:string)=>response(url.endsWith("/health")?{}:{id:"session",annotations:remote})));
  const copied=vi.fn();
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" copyToClipboard={false} onCopy={copied}/>);
  await waitFor(()=>expect(Source.instances.length).toBe(1));
  fireEvent.click(root().getByRole("button",{name:"Start feedback mode"}));
  await waitFor(()=>expect(root().getByRole("button",{name:"Copy feedback"}).hasAttribute("disabled")).toBe(false));
  remote=[{...remote[0],status:"resolved"},remote[1]];
  await act(async()=>{
    if(trigger==="periodic check") for(const tick of intervals) await tick();
    else Source.instances[0].dispatchEvent(new Event("open"));
  });
  await waitFor(()=>expect(loadAnnotations<Annotation>("/reconnect-test").map(a=>a.id)).toEqual(["still-pending"]));
  await waitFor(()=>expect(document.querySelector("agentation-toolbar")!.shadowRoot!.querySelectorAll("[data-annotation-marker]")).toHaveLength(1));
  fireEvent.click(root().getByRole("button",{name:"Copy feedback"}));
  await waitFor(()=>expect(copied).toHaveBeenCalledOnce());
  expect(copied.mock.calls[0][0]).toContain("Keep still-pending");
  expect(copied.mock.calls[0][0]).not.toContain("Keep resolved-later");
});

it.each([
  ["join", "edit"], ["join", "delete"],
  ["new session", "edit"], ["new session", "delete"],
])("keeps a local change during an annotation upload (%s, %s)", async (sessionMode, change) => {
  const original = note("uploading-note");
  saveAnnotations("/reconnect-test", [original]);
  let finishUpload!: (value: unknown) => void;
  const uploading = new Promise(resolve => { finishUpload = resolve; });
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (url.endsWith("/sessions/session/annotations") && options?.method === "POST") return uploading;
    return response(url.endsWith("/health") ? {} : { id: "session", annotations: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId={sessionMode === "join" ? "session" : undefined} />);
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("http://reconnect.test/sessions/session/annotations", expect.objectContaining({ method: "POST" })));
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  fireEvent.click(root().getByRole("button", { name: /^Edit annotation 1:/ }));
  if (change === "edit") {
    fireEvent.change(root().getByDisplayValue(original.comment), { target: { value: "Keep edit during upload" } });
    fireEvent.click(root().getByRole("button", { name: "Save" }));
  } else {
    fireEvent.click(root().getByRole("button", { name: "Delete annotation" }));
  }
  fetchMock.mockClear();
  await act(async () => finishUpload({ ok: true, json: async () => ({ ...original, id: "server-note", sessionId: "session" }) }));
  await waitFor(() => expect(loadAnnotations<Annotation>("/reconnect-test")).toEqual(change === "edit" ? [
    expect.objectContaining({ id: "server-note", comment: "Keep edit during upload" }),
  ] : []));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("http://reconnect.test/annotations/server-note", expect.objectContaining(change === "edit" ? {
    method: "PATCH", body: JSON.stringify({ comment: "Keep edit during upload" }),
  } : { method: "DELETE" })));
});

it("names the author of joined and newly saved feedback when the server does", async () => {
  const remote = { ...note("by-someone-else"), authorId: "7", authorName: "Ada Lovelace" };
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    response(url.endsWith("/health") ? {} : { id: "session", annotations: [remote] })));
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" />);
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  const marker = await root().findByRole("button", { name: /^Edit annotation 1: button, by Ada Lovelace$/ });
  fireEvent.mouseOver(marker);
  await waitFor(() => expect(document.querySelector("agentation-toolbar")!.shadowRoot!
    .querySelector("[data-annotation-author]")?.textContent).toBe("Ada Lovelace"));
});

it("leaves feedback unattributed when the server sends no author name", async () => {
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    response(url.endsWith("/health") ? {} : { id: "session", annotations: [note("anonymous")] })));
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" />);
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  const marker = await root().findByRole("button", { name: /^Edit annotation 1: button$/ });
  fireEvent.mouseOver(marker);
  await waitFor(() => expect(document.querySelector("agentation-toolbar")!.shadowRoot!
    .querySelector("[data-annotation-card]")).not.toBeNull());
  expect(document.querySelector("agentation-toolbar")!.shadowRoot!.querySelector("[data-annotation-author]")).toBeNull();
});

it("posts a reply to the annotation's thread, shows the server's thread, and keeps the draft when sending fails", async () => {
  const remote = { ...note("discussed"), sessionId: "session", thread: [] };
  let failNext = true;
  const fetchMock = vi.fn((url: string, options?: RequestInit) => {
    if (url.endsWith("/annotations/discussed/thread")) {
      if (failNext) { failNext = false; return Promise.resolve({ ok: false, status: 500, json: async () => ({}) }); }
      return response({ ...remote, thread: [
        { id: "r1", role: "human", content: JSON.parse(String(options!.body)).content, timestamp: 1, authorName: "Grace Hopper" },
        { id: "r2", role: "agent", content: "Done", timestamp: 2 },
      ] });
    }
    return response(url.endsWith("/health") ? {} : { id: "session", annotations: [remote] });
  });
  vi.stubGlobal("fetch", fetchMock);
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" />);
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  fireEvent.click(await root().findByRole("button", { name: /^Edit annotation 1:/ }));
  const field = root().getByRole("textbox", { name: "Reply" });
  fireEvent.change(field, { target: { value: "  Looks good  " } });
  fireEvent.keyDown(field, { key: "Enter" });
  await root().findByRole("alert");
  expect((field as HTMLTextAreaElement).value).toBe("  Looks good  ");
  fireEvent.click(root().getByRole("button", { name: "Reply" }));
  await waitFor(() => expect((field as HTMLTextAreaElement).value).toBe(""));
  expect(fetchMock).toHaveBeenLastCalledWith("http://reconnect.test/annotations/discussed/thread", expect.objectContaining({
    method: "POST", body: JSON.stringify({ role: "human", content: "Looks good" }),
  }));
  const replies = document.querySelector("agentation-toolbar")!.shadowRoot!.querySelectorAll("[data-annotation-replies] li");
  expect([...replies].map(li => li.textContent)).toEqual([
    expect.stringMatching(/^Grace Hopper.*Looks good$/), expect.stringMatching(/^Agent.*Done$/),
  ]);
  expect(root().queryByRole("alert")).toBeNull();
});

it("applies other people's new, edited, deleted and replied-to feedback on the next check without disturbing work in progress", async () => {
  const mine = { ...note("mine"), sessionId: "session", authorName: "Me" };
  const theirs = { ...note("theirs"), sessionId: "session", authorName: "Ada Lovelace" };
  let remote: Annotation[] = [mine, theirs];
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    response(url.endsWith("/health") ? {} : { id: "session", annotations: remote })));
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" />);
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  fireEvent.click(await root().findByRole("button", { name: /^Edit annotation 1:/ }));
  fireEvent.change(root().getByDisplayValue("Keep mine"), { target: { value: "Unsaved wording" } });
  fireEvent.change(root().getByRole("textbox", { name: "Reply" }), { target: { value: "Unsent reply" } });

  remote = [
    { ...mine, comment: "Changed elsewhere", thread: [{ id: "r1", role: "human", content: "Seen", timestamp: 1, authorName: "Ada Lovelace" }] },
    { ...note("new"), sessionId: "session", authorName: "Grace Hopper" },
  ];
  await act(async () => { for (const tick of intervals) await tick(); });

  const shadow = document.querySelector("agentation-toolbar")!.shadowRoot!;
  await waitFor(() => expect([...shadow.querySelectorAll("[data-annotation-marker]")].map(m => m.getAttribute("aria-label")))
    .toEqual(["Edit annotation 1: button, by Me", "Edit annotation 2: button, by Grace Hopper"]));
  expect(shadow.querySelector("[data-annotation-replies] li")?.textContent).toContain("Seen");
  expect(root().getByDisplayValue("Unsaved wording")).toBeTruthy();
  expect((root().getByRole("textbox", { name: "Reply" }) as HTMLTextAreaElement).value).toBe("Unsent reply");
});

it("restores a note and says why when the server refuses an edit or a delete", async () => {
  const theirs = { ...note("theirs"), sessionId: "session" };
  vi.stubGlobal("fetch", vi.fn((url: string, options?: RequestInit) => {
    if (options?.method === "PATCH" || options?.method === "DELETE") return Promise.resolve({
      ok: false, status: 403, json: async () => ({ message: `Not yours to ${options.method === "PATCH" ? "change" : "delete"}.` }),
    });
    return response(url.endsWith("/health") ? {} : { id: "session", annotations: [theirs] });
  }));
  render(<PageFeedbackToolbarCSS endpoint="http://reconnect.test" sessionId="session" />);
  fireEvent.click(root().getByRole("button", { name: "Start feedback mode" }));
  fireEvent.click(await root().findByRole("button", { name: /^Edit annotation 1:/ }));
  fireEvent.change(root().getByDisplayValue("Keep theirs"), { target: { value: "Overwritten" } });
  fireEvent.click(root().getByRole("button", { name: "Save" }));
  expect((await root().findByRole("status")).textContent).toBe("Not yours to change.");
  await waitFor(() => expect(loadAnnotations<Annotation>("/reconnect-test").map(a => a.comment)).toEqual(["Keep theirs"]));

  await waitFor(() => expect(root().queryByRole("button", { name: "Save" })).toBeNull());
  fireEvent.click(root().getByRole("button", { name: /^Edit annotation 1:/ }));
  fireEvent.click(root().getByRole("button", { name: "Delete annotation" }));
  await waitFor(() => expect(root().getByRole("status").textContent).toBe("Not yours to delete."));
  await waitFor(() => expect(document.querySelector("agentation-toolbar")!.shadowRoot!.querySelectorAll("[data-annotation-marker]")).toHaveLength(1));
  expect(loadAnnotations<Annotation>("/reconnect-test").map(a => a.comment)).toEqual(["Keep theirs"]);
});
