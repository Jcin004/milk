const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
    const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
    try {
        const page = await browser.newPage();
        await page.setContent('<!doctype html><html lang="zh"><body></body></html>');
        await page.evaluate(() => {
            window.SESSION_ID = 'session-a'; window.customReplies = ['你好'];
            window.storage = new Map();
            window.localforage = { setItem: async (key, value) => storage.set(key, structuredClone(value)) };
            window.getStorageKey = key => SESSION_ID + '_' + key;
            window._makeOverlay = () => document.createElement('div');
            window.renderReplyLibrary = () => {};
            window.showNotification = text => { window.notice = text; };
        });
        await page.addScriptTag({ content: fs.readFileSync(path.resolve(__dirname, '../js/features/reply-audio.js'), 'utf8') });
        const wav = await page.evaluate(() => {
            const pcm = new Float32Array(4800);
            for (let i = 0; i < pcm.length; i++) pcm[i] = Math.sin(i * 440 * Math.PI * 2 / 48000) * 0.1;
            return Array.from(new Uint8Array(ReplyAudio.encodeWav({
                length: pcm.length, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => pcm
            })));
        });
        async function open() {
            await page.evaluate(() => {
                document.body.replaceChildren();
                const card = document.createElement('div');
                card.innerHTML = '<div></div><div class="rl-card-actions"></div>';
                ReplyAudio.addControls(card, '你好');
                document.body.appendChild(card);
            });
            await page.getByRole('button', { name: '为这条文本上传或更换语音' }).click();
        }
        await open();
        await page.getByLabel('选择音频或视频').setInputFiles({ name: 'voice.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) });
        await page.getByRole('status').filter({ hasText: '已读取' }).waitFor();
        // Exercise the real browser decoder and real HTMLAudioElement.
        await page.evaluate(async () => {
            const audio = document.querySelector('audio');
            await audio.play();
            await new Promise((resolve, reject) => {
                audio.onended = resolve; audio.onerror = reject;
            });
        });
        await page.getByRole('button', { name: '保存', exact: true }).click();
        await page.waitForFunction(() => notice === '语音已保存');
        if (!await page.evaluate(() => storage.get('session-a_customRepliesAudio')['你好'].dataUrl.startsWith('data:audio/')))
            throw Error('Audio not saved');
        await open();
        await page.getByRole('button', { name: '移除语音' }).click();
        await page.getByRole('button', { name: '取消', exact: true }).click();
        if (!await page.evaluate(() => !!ReplyAudio.snapshot('你好'))) throw Error('Cancel changed attachment');
        await open();
        await page.evaluate(() => {
            localforage.setItem = async () => { throw Error('QuotaExceededError'); };
        });
        await page.getByRole('button', { name: '移除语音' }).click();
        await page.getByRole('button', { name: '保存', exact: true }).click();
        await page.getByRole('status').filter({ hasText: '保存失败' }).waitFor();
        if (!await page.evaluate(() => !!ReplyAudio.snapshot('你好'))) throw Error('Failed write changed attachment');
        await page.getByRole('button', { name: '取消', exact: true }).click();
        await open();
        await page.evaluate(() => { SESSION_ID = 'session-b'; });
        await page.getByRole('button', { name: '保存', exact: true }).click();
        await page.getByRole('status').filter({ hasText: '会话或条目已改变' }).waitFor();
        // Video-like input takes the audio-only extraction branch after decoding.
        // Real MP4 container coverage still requires a device fixture.
        const extracted = await page.evaluate(async bytes => {
            const file = new File([new Uint8Array(bytes)], 'clip.mp4', { type: 'video/mp4' });
            return ReplyAudio.importFile(file);
        }, wav);
        if (!extracted.dataUrl.startsWith('data:audio/wav;')) throw Error('Video extraction output is not audio');
        const { execFileSync } = require('node:child_process');
        const mp4 = execFileSync('ffmpeg', ['-v','error',
            '-f','lavfi','-i','color=c=black:s=16x16:r=10:d=0.5',
            '-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=0.5',
            '-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',
            '-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1']);
        const realVideo = await page.evaluate(bytes => ReplyAudio.importFile(
            new File([new Uint8Array(bytes)], 'real-clip.mp4', { type: 'video/mp4' })
        ), Array.from(mp4));
        if (!realVideo.dataUrl.startsWith('data:audio/wav;') || realVideo.duration < 0.4)
            throw Error('Real MP4 extraction failed');
        await page.evaluate(async entry => {
            const audio = ReplyAudio.player(entry);
            document.body.appendChild(audio);
            const ended = new Promise((resolve, reject) => { audio.onended = resolve; audio.onerror = reject; });
            await audio.play(); await ended;
        }, realVideo);
        console.log('Browser audio checks and real H.264/AAC MP4 extraction/playback passed');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
