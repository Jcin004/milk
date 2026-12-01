const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const host = {};
// Use shared built-ins so prototype and ArrayBuffer assertions remain meaningful.
const sandbox = { window: host, Map, Date, ArrayBuffer, DataView, Uint8Array, Float32Array, TextEncoder, TextDecoder };
vm.createContext(sandbox);
for (const file of ['js/features/reply-audio.js', 'js/backup-engine.js'])
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox);

function runAudioChecks(api, backup, host) {
    let count = 0;
    function check(value, message) { if (!value) throw new Error(message); count++; }
    const entry = { dataUrl: 'data:audio/wav;base64,' + 'A'.repeat(1024), duration: 1.5, name: '<voice>.wav' };
    const normalized = api.normalize(JSON.parse('{"__proto__":' + JSON.stringify(entry) + '}'));
    check(Object.getPrototypeOf(normalized) === null, 'null prototype');
    check(normalized.__proto__.duration === 1.5, 'literal text key preserved');
    check(Object.keys(api.normalize({ a: { ...entry, dataUrl: 'javascript:alert(1)' } })).length === 0, 'unsafe media rejected');
    check(Object.keys(api.normalize({ a: { ...entry, duration: Infinity } })).length === 0, 'invalid duration rejected');
    check(Object.keys(api.normalize(null)).length === 0, 'old backups accepted');
    host.customRepliesAudio = api.normalize({ a: entry, b: entry });
    check(Object.keys(api.select(['b'])).join() === 'b', 'group export scoped');
    const snapshot = api.snapshot('a');
    check(snapshot && snapshot !== host.customRepliesAudio.a, 'message owns attachment snapshot');
    api.rename('a', 'renamed', ['renamed', 'b']);
    check(!api.snapshot('a') && api.snapshot('renamed'), 'rename follows text');
    api.prune(['b']);
    check(!api.snapshot('renamed') && snapshot.dataUrl === entry.dataUrl, 'delete does not break old messages');
    api.mergeImport({ c: entry }, ['c'], false);
    check(api.snapshot('b') && api.snapshot('c'), 'append preserves existing');
    api.mergeImport(undefined, ['old plain text'], true);
    check(Object.keys(host.customRepliesAudio).length === 0, 'old overwrite clears stale audio');
    host.customRepliesAudio = api.normalize({ a: entry });
    api.rename('a', 'b', ['a', 'b']);
    check(api.snapshot('a') && api.snapshot('b'), 'duplicate source text kept');
    const wav = api.encodeWav({ numberOfChannels: 2, length: 2, sampleRate: 48000,
        getChannelData: ch => ch ? new Float32Array([0.5, -0.5]) : new Float32Array([-2, 2]) });
    const bytes = new Uint8Array(wav), view = new DataView(wav);
    check(String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF', 'WAV header');
    check(view.getUint32(40, true) === 8 && view.getUint16(22, true) === 2, 'stereo PCM size');
    check(view.getInt16(44, true) === -32768 && view.getInt16(48, true) === 32767, 'PCM clipping/interleave');
    const state = { store: {}, map: new Map(), n: 0 };
    const extracted = backup.extractMediaTree({ library: entry, message: snapshot }, state);
    check(Object.keys(state.store).length === 1, 'ZIP deduplicates same audio across library and messages');
    const restored = backup.inlineMediaTree(extracted, state.store);
    check(restored.library.dataUrl === entry.dataUrl && restored.message.dataUrl === entry.dataUrl, 'audio restored from media store');
    check(backup.shouldSkipKeyGroupChat('s_customRepliesAudio', {inclCustom:false}), 'reply audio excluded when replies excluded');
    return count;
}

console.log(runAudioChecks(host.ReplyAudio, host.ChatBackup, host) + ' audio regression checks passed');
for (const file of ['js/core.js','js/features/reply-library.js','js/features/reply-audio.js','js/backup-engine.js','js/utils.js'])
    new vm.Script(fs.readFileSync(path.join(root, file), 'utf8'), { filename: file });
console.log('Changed JavaScript syntax passed');
