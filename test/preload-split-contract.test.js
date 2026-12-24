'use strict';

const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

function loadPreload() {
  const originalLoad = Module._load;
  const state = { exposed: null, invocations: [] };
  Module._load = function (request, parent, isMain) {
    if (request === 'electron') {
      return {
        contextBridge: {
          exposeInMainWorld: (key, value) => {
            state.exposed = value;
          }
        },
        ipcRenderer: {
          invoke: (...args) => {
            state.invocations.push(args);
            return Promise.resolve({ ok: true });
          },
          on: () => {},
          send: () => {}
        }
      };
    }
    return originalLoad.apply(this, arguments);
  };
  try {
    const target = require.resolve('../preload.js');
    delete require.cache[target];
    require(target);
  } finally {
    Module._load = originalLoad;
  }
  return state;
}

test('Preload 契約：window.api.local.split 存在且為 function', () => {
  const { exposed } = loadPreload();
  assert.ok(exposed, 'preload 應呼叫 exposeInMainWorld');
  assert.ok(exposed.local, 'api.local 應存在');
  assert.strictEqual(typeof exposed.local.split, 'function');
});

test('Preload 契約：split 轉送 calendar:local:split 且 payload 完整', async () => {
  const { exposed, invocations } = loadPreload();
  const payload = {
    masterUid: 'local-abc@oncallendar',
    masterRecurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'],
    create: { summary: '拆分後行程', start: { dateTime: '2026-12-28T09:00:00' } },
    cut: '2026-12-28'
  };
  await exposed.local.split(payload);
  assert.strictEqual(invocations.length, 1);
  assert.strictEqual(invocations[0][0], 'calendar:local:split');
  assert.deepStrictEqual(invocations[0][1], payload);
});

test('Preload 契約：既有 local 方法未被破壞', () => {
  const { exposed } = loadPreload();
  for (const name of ['pickDir', 'list', 'save', 'remove', 'backup']) {
    assert.strictEqual(typeof exposed.local[name], 'function', `local.${name} 應存在`);
  }
});