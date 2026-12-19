import test from "node:test";
import assert from "node:assert/strict";
import { messageLines, messagePage, pageLine } from "../wbs13_pages.ts";

test("message lines fit fifteen UTF-8 bytes and fill in the name", () => {
  assert.equal(pageLine("  See you soon  "), "See you soon");
  assert.equal(pageLine("Have a very nice day"), "Have a very nic");
  // Never split a multi-byte character; drop characters that break JSON text.
  assert.equal(pageLine("ééééééééé"), "ééééééé");
  assert.equal(pageLine('say "hi"\n\\now'), "say  hi   now");
  assert.deepEqual(messageLines("Bye {name}|À demain", "Sam"), ["Bye Sam", "À demain"]);
  assert.deepEqual(messageLines("Only one", "Sam"), ["Only one"]);
  assert.deepEqual(messageLines("a|b|c|d", "Sam"), ["a", "b", "c"]);
});

test("message entries can be addressed to one user by first name", () => {
  const config = "sam: Hi {name}|Go go go ; Everyone else|bye; Alex : One|Two|Three";
  assert.deepEqual(messageLines(config, "Sam"), ["Hi Sam", "Go go go"]);
  assert.deepEqual(messageLines(config, "ALEX"), ["One", "Two", "Three"]);
  assert.deepEqual(messageLines(config, "Kim"), ["Everyone else", "bye"]);
  // Without a general entry, other users get no page.
  assert.deepEqual(messageLines("Sam: Hi", "Kim"), []);
  assert.deepEqual(messageLines("Sam: Hi", "Sam"), ["Hi"]);
});

test("messagePage is a partner screen with three text lines", () => {
  const page = messagePage(1017, 5, ["Bye Sam", "À demain", "Ciao"]) as any;
  assert.deepEqual(page, {
    id: 7017,
    src: 2,
    start: 0,
    end: 0,
    rk: 5,
    images: [],
    cont: [
      { msg: "Bye Sam", style: 1 },
      { msg: "À demain", style: 2 },
      { msg: "Ciao", style: 3 },
    ],
  });
  assert.deepEqual(Object.keys(page).slice(0, 5), ["id", "src", "start", "end", "rk"]);
  // Fewer lines still fill all three styles.
  const msgs = (lines: string[]) =>
    (messagePage(1, 2, lines) as any).cont.map((c: any) => c.msg);
  assert.deepEqual(msgs(["Hi"]), ["", "Hi", ""]);
  assert.deepEqual(msgs(["a", "b"]), ["a", "b", ""]);
  assert.equal(messagePage(1, 2, []), null);
});
