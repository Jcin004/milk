/**
 * Audio attachments for existing text replies. Text/group/random selection stays unchanged.
 * Audio is stored as portable data URLs so the existing ZIP backup can extract it.
 */
(function (global) {
    'use strict';
    const MAX_BYTES = 20 * 1024 * 1024;
    global.customRepliesAudio = Object.create(null);

    function valid(entry) {
        return !!entry && typeof entry.dataUrl === 'string' &&
            entry.dataUrl.length <= MAX_BYTES * 1.5 &&
            /^data:audio\/[a-z0-9.+-]+;base64,[a-z0-9+/]*={0,2}$/i.test(entry.dataUrl) &&
            Number.isFinite(entry.duration) && entry.duration > 0;
    }
    function normalize(input) {
        const out = Object.create(null);
        if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
        Object.keys(input).forEach(text => {
            const a = input[text];
            if (valid(a)) out[text] = {
                dataUrl: a.dataUrl, duration: a.duration,
                name: String(a.name || '语音').slice(0, 200)
            };
        });
        return out;
    }
    function select(texts, input) {
        const source = normalize(input || global.customRepliesAudio);
        const out = Object.create(null);
        texts.forEach(text => { if (Object.prototype.hasOwnProperty.call(source, text)) out[text] = source[text]; });
        return out;
    }
    function mergeImport(input, texts, overwrite) {
        const incoming = select(texts, input || {});
        const result = overwrite ? Object.create(null) : normalize(global.customRepliesAudio);
        Object.keys(incoming).forEach(text => {
            if (overwrite || !Object.prototype.hasOwnProperty.call(result, text)) result[text] = incoming[text];
        });
        global.customRepliesAudio = result;
    }
    function rename(oldText, newText, replies) {
        if (oldText === newText) return;
        const map = global.customRepliesAudio;
        if (Object.prototype.hasOwnProperty.call(map, oldText)) {
            if (!Object.prototype.hasOwnProperty.call(map, newText)) map[newText] = map[oldText];
            if (!replies.includes(oldText)) delete map[oldText];
        }
    }
    function prune(replies) {
        global.customRepliesAudio = select(replies);
    }
    function snapshot(text) {
        const a = global.customRepliesAudio[text];
        return valid(a) ? { ...a } : null;
    }
    function encodeWav(buffer) {
        const channels = Math.min(2, buffer.numberOfChannels);
        const frames = buffer.length;
        const ab = new ArrayBuffer(44 + frames * channels * 2);
        const view = new DataView(ab);
        function word(offset, text) {
            for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
        }
        word(0, 'RIFF'); view.setUint32(4, ab.byteLength - 8, true); word(8, 'WAVE');
        word(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
        view.setUint16(22, channels, true); view.setUint32(24, buffer.sampleRate, true);
        view.setUint32(28, buffer.sampleRate * channels * 2, true);
        view.setUint16(32, channels * 2, true); view.setUint16(34, 16, true);
        word(36, 'data'); view.setUint32(40, ab.byteLength - 44, true);
        const data = Array.from({ length: channels }, (_, ch) => buffer.getChannelData(ch));
        let offset = 44;
        for (let i = 0; i < frames; i++) {
            for (let ch = 0; ch < channels; ch++) {
                const sample = Math.max(-1, Math.min(1, data[ch][i]));
                view.setInt16(offset, sample < 0 ? sample * 32768 : sample * 32767, true);
                offset += 2;
            }
        }
        return ab;
    }
    function readDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('读取文件失败，请重新选择'));
            reader.readAsDataURL(blob);
        });
    }
    async function importFile(file) {
        if (!file || !file.size) throw new Error('文件为空');
        if (file.size > MAX_BYTES) throw new Error('请选择不超过 20 MB 的音频或视频片段');
        const AudioContext = global.AudioContext || global.webkitAudioContext;
        if (!AudioContext) throw new Error('当前浏览器不支持音频解码');
        const context = new AudioContext();
        try {
            const decoded = await context.decodeAudioData(await file.arrayBuffer());
            if (!decoded.length || !decoded.duration || decoded.duration > 120)
                throw new Error('请选择 2 分钟以内、包含声音的片段');
            const video = /^video\//i.test(file.type) || /\.(mp4|mov|mkv|webm|avi)$/i.test(file.name);
            // Video must become an audio-only file. Original audio files keep their bytes.
            const knownAudio = /^audio\/[a-z0-9.+-]+$/i.test(file.type);
            const blob = video || !knownAudio
                ? new Blob([encodeWav(decoded)], { type: 'audio/wav' })
                : file;
            if (blob.size > MAX_BYTES) throw new Error('提取的音频超过 20 MB，请选择更短的片段');
            return { name: file.name, duration: decoded.duration, dataUrl: await readDataUrl(blob) };
        } catch (e) {
            if (e.name === 'EncodingError' || e.name === 'NotSupportedError')
                throw new Error('当前浏览器无法读取此文件的音轨，请换用 MP3、WAV 或其他视频编码');
            throw e;
        } finally { await context.close(); }
    }
    function player(entry) {
        if (!valid(entry)) return null;
        const el = document.createElement('audio');
        el.controls = true;
        el.preload = 'none';
        el.src = entry.dataUrl;
        el.setAttribute('aria-label', '播放语音');
        el.style.cssText = 'display:block;width:100%;min-width:180px;max-width:280px;height:40px;margin-top:8px;';
        el.addEventListener('click', e => e.stopPropagation());
        el.addEventListener('play', () => {
            document.querySelectorAll('audio').forEach(other => { if (other !== el) other.pause(); });
        });
        return el;
    }
    function addControls(card, text) {
        const actions = card.querySelector('.rl-card-actions');
        if (!actions) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'rl-act-btn';
        button.textContent = snapshot(text) ? '语音 ✓' : '语音';
        button.title = '上传或更换语音';
        button.setAttribute('aria-label', '为这条文本上传或更换语音');
        button.onclick = e => { e.stopPropagation(); edit(text); };
        actions.prepend(button);
        const a = player(snapshot(text));
        if (a) card.firstElementChild.appendChild(a);
    }
    function edit(text) {
        const session = SESSION_ID;
        const storageKey = getStorageKey('customRepliesAudio');
        let draft = snapshot(text);
        let busy = false;
        const overlay = _makeOverlay();
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', '条目语音');
        const panel = document.createElement('div');
        panel.style.cssText = 'background:var(--secondary-bg);color:var(--text-primary);padding:20px;border-radius:16px;width:min(90vw,440px);max-height:85vh;overflow:auto;';
        const heading = document.createElement('h3');
        heading.textContent = '条目语音';
        const quote = document.createElement('p');
        quote.textContent = text;
        quote.style.cssText = 'white-space:pre-wrap;max-height:100px;overflow:auto;';
        const input = document.createElement('input');
        input.type = 'file'; input.accept = 'audio/*,video/*,.mp3,.m4a,.wav,.mp4,.mov,.webm';
        input.setAttribute('aria-label', '选择音频或视频');
        const hint = document.createElement('p');
        hint.textContent = '选择音频或视频片段（20 MB、2 分钟以内），视频将提取声音。';
        const status = document.createElement('p');
        status.setAttribute('role', 'status');
        const preview = document.createElement('div');
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;gap:12px;margin-top:16px;';
        function button(label) {
            const b = document.createElement('button');
            b.type = 'button'; b.textContent = label; row.appendChild(b); return b;
        }
        const remove = button('移除语音');
        const cancel = button('取消');
        const save = button('保存');
        function refresh() {
            preview.querySelectorAll('audio').forEach(a => a.pause());
            preview.replaceChildren();
            if (draft) {
                const label = document.createElement('p');
                label.textContent = draft.name + ' · ' + Math.ceil(draft.duration) + ' 秒';
                preview.append(label, player(draft));
            }
            remove.disabled = busy || !draft;
        }
        function close() {
            preview.querySelectorAll('audio').forEach(a => { a.pause(); a.removeAttribute('src'); a.load(); });
            overlay.remove(); document.removeEventListener('keydown', onKey);
            previousFocus?.focus();
        }
        function onKey(e) { if (e.key === 'Escape' && !busy) close(); }
        const previousFocus = document.activeElement;
        remove.onclick = () => { draft = null; refresh(); };
        cancel.onclick = close;
        input.onchange = async () => {
            const file = input.files[0]; if (!file) return;
            busy = true; save.disabled = cancel.disabled = input.disabled = remove.disabled = true;
            status.textContent = '正在读取音轨…';
            try { draft = await importFile(file); status.textContent = '已读取，可以试听后保存'; }
            catch (e) { status.textContent = e.message; }
            finally {
                busy = false; save.disabled = cancel.disabled = input.disabled = false; input.value = ''; refresh();
            }
        };
        save.onclick = async () => {
            if (busy) return;
            if (SESSION_ID !== session || !customReplies.includes(text)) {
                status.textContent = '会话或条目已改变，请重新打开'; return;
            }
            busy = true; save.disabled = cancel.disabled = input.disabled = remove.disabled = true;
            const next = normalize(global.customRepliesAudio);
            if (draft) next[text] = draft; else delete next[text];
            try {
                // Await the real write; never show a successful save after a quota failure.
                await localforage.setItem(storageKey, next);
                if (SESSION_ID === session) {
                    global.customRepliesAudio = next;
                    renderReplyLibrary();
                }
                close();
                showNotification('语音已保存', 'success');
            } catch (e) {
                status.textContent = '保存失败，可能是存储空间不足；请重试';
            } finally {
                busy = false; save.disabled = cancel.disabled = input.disabled = false; refresh();
            }
        };
        panel.append(heading, quote, input, hint, status, preview, row);
        overlay.appendChild(panel); document.body.appendChild(overlay);
        document.addEventListener('keydown', onKey); refresh(); input.focus();
    }
    global.ReplyAudio = { normalize, select, mergeImport, rename, prune, snapshot, encodeWav, importFile, player, addControls };
})(typeof window !== 'undefined' ? window : this);
