// SPDX-License-Identifier: MPL-2.0
import type {ProjectRecordingHost} from './project-host.ts';
import {longest} from './options.ts';
import {texts} from './text.ts';

/** A trusted prompt and a local preview. Never expose a media handle to blocks. */
export function projectControls(document: Document, locale: string, events: ProjectRecordingHost['events']) {
    const view = document.defaultView!;
    const t = texts(locale);
    const ja = locale.startsWith('ja');
    const panel = () => {
        const host = document.createElement('div');
        host.dataset.twPlusProjectRecorder = '';
        const root = host.attachShadow({mode: 'open'});
        const content = document.createElement('section');
        content.setAttribute('role', 'dialog');
        content.popover = 'manual';
        content.style.cssText = 'position:fixed;inset:auto;left:8px;bottom:8px;margin:0;width:320px;max-width:calc(100vw - 48px);max-height:calc(100vh - 48px);overflow:auto;padding:12px;background:white;color:#222;border:2px solid #b42318;border-radius:10px;font:14px/1.5 system-ui';
        for (const kind of ['keydown', 'keypress', 'keyup']) host.addEventListener(kind, event => event.stopPropagation());
        root.append(content);
        document.body.append(host);
        if (content.showPopover) content.showPopover();
        else content.style.zIndex = '2147483647';
        return {content, remove: () => host.remove()};
    };
    let discard: (() => void) | undefined;
    const ui: ProjectRecordingHost = {
        stage: () => document.querySelector('[data-gui-stage]'), events,
        confirm({stage, signal, notice, soundNotice, format, approve, stop}) {
            discard?.();
            const {content, remove} = panel();
            const label = document.createElement('strong');
            const allow = document.createElement('button');
            const cancel = document.createElement('button');
            const description = document.createElement('p');
            const sound = document.createElement('input');
            label.textContent = t.stage + ' · ' + t[format] + ' · ' + t.limit(longest[format]);
            description.textContent = notice;
            allow.textContent = ja ? 'ステージの録画を許可' : 'Allow stage recording';
            cancel.textContent = ja ? '取り消す' : 'Cancel';
            content.append(label, description);
            if (soundNotice) {
                const check = document.createElement('label');
                sound.type = 'checkbox';
                check.append(sound, soundNotice);
                content.append(check, document.createElement('br'));
                allow.disabled = true;
                sound.onchange = () => {allow.disabled = !sound.checked;};
            }
            content.append(allow, cancel);
            cancel.onclick = stop;
            const place = () => {
                const frame = stage.getBoundingClientRect();
                const {width, height} = content.getBoundingClientRect();
                content.style.left = '8px';
                content.style.bottom = '8px';
                if (frame.left > width + 8 || view.innerHeight - frame.bottom > height + 8) return true;
                if (view.innerWidth - frame.right > width + 8) {
                    content.style.left = view.innerWidth - width - 8 + 'px';
                    return true;
                }
                if (frame.top > height + 8) {
                    content.style.bottom = view.innerHeight - height - 8 + 'px';
                    return true;
                }
                return false;
            };
            let frame: number | undefined;
            const watch = () => {
                if (signal.aborted) return;
                if (!place() || !content.isConnected) return stop();
                frame = view.requestAnimationFrame(watch);
            };
            signal.addEventListener('abort', () => {
                if (frame !== undefined) view.cancelAnimationFrame(frame);
                remove();
            }, {once: true});
            allow.onclick = event => {
                if (!event.isTrusted || signal.aborted) return;
                label.textContent = ja ? 'ステージの録画・共有' : 'Recording / sharing stage';
                cancel.textContent = t.stop;
                content.replaceChildren(label, document.createElement('br'), cancel);
                if (!place()) return stop();
                approve(event, sound.checked);
                watch();
            };
            place();
        },
        preview(file, close) {
            discard?.();
            const {content, remove} = panel();
            const url = URL.createObjectURL(file.blob);
            const media = document.createElement(file.extension === 'gif' ? 'img' : 'video');
            media.src = url;
            if ('controls' in media) media.controls = true;
            media.style.cssText = 'display:block;max-width:100%;max-height:45vh';
            const link = document.createElement('a');
            link.textContent = t.save;
            link.href = url;
            link.download = 'stage.' + file.extension;
            const done = document.createElement('button');
            done.textContent = t.close;
            discard = () => {
                discard = undefined;
                remove();
                URL.revokeObjectURL(url);
                close();
            };
            done.onclick = discard;
            content.append(t.result + ' · ' + file.extension.toUpperCase(), media, link, ' ', done);
        }
    };
    return {ui, dispose: () => discard?.()};
}
