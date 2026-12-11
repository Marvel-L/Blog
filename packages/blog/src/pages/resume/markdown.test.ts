import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import Highlight from '@tiptap/extension-highlight';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { cleanResumeHtml, htmlToMarkdown, markdownToHtml, RED, GREEN } from './markdown';
import { validResumeState, validateResume } from './model';
import { ResumeImage } from './image';

describe('resume Markdown document conversion', () => {
  it.each(['- [ ]', '- [x]'])('preserves an empty task after saving and reloading: %s', (input) => {
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), TaskList, TaskItem],
      content: markdownToHtml(input),
    });
    try {
      expect(editor.state.doc.firstChild?.type.name).toBe('taskList');
      expect(editor.state.doc.firstChild?.firstChild?.attrs.checked).toBe(input === '- [x]');
      const before = editor.getJSON();
      const exported = htmlToMarkdown(editor.getHTML());
      expect(exported).toBe(input);
      editor.commands.setContent(markdownToHtml(exported));
      expect(editor.getJSON()).toEqual(before);
    } finally {
      editor.destroy();
    }
  });
  it('round trips nested tasks, checked state, multiline content and inline formatting through visual editing', () => {
    const input =
      '- [ ] **整理主稿**\n\n    补充说明\n\n    - [x] ~~旧方案~~\n    - [ ] [来源](/Blog/book)\n\n- [x] 已确认';
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), TaskList, TaskItem.configure({ nested: true })],
      content: markdownToHtml(input),
    });
    try {
      const before = editor.getJSON();
      const exported = htmlToMarkdown(editor.getHTML());
      expect(exported).toContain('- [ ] **整理主稿**');
      expect(exported).toContain('- [x] ~~旧方案~~');
      expect(exported).toContain('- [ ] [来源](/Blog/book)');
      expect(exported).toContain('补充说明');
      editor.commands.setContent(markdownToHtml(exported));
      expect(editor.getJSON()).toEqual(before);
    } finally {
      editor.destroy();
    }
  });
  it('preserves ordinary bullets mixed with tasks and filters non-checkbox form inputs', () => {
    const editor = new Editor({
      extensions: [StarterKit.configure({ trailingNode: false }), TaskList, TaskItem.configure({ nested: true })],
      content: markdownToHtml('- 普通条目\n- [x] 已完成\n- 另一个条目\n- [ ] 待完成'),
    });
    try {
      expect(editor.state.doc.content.content.map((node) => node.type.name)).toEqual([
        'bulletList',
        'taskList',
        'bulletList',
        'taskList',
      ]);
      const before = editor.getJSON();
      const exported = htmlToMarkdown(editor.getHTML());
      editor.commands.setContent(markdownToHtml(exported));
      expect(editor.getJSON()).toEqual(before);
      const clean = cleanResumeHtml(
        '<input type="text" value="隐藏字段"><input type="checkbox"><ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox" onclick="alert(1)"></label><div><p>已完成</p></div></li></ul><p data-type="taskItem" data-checked="true">正文</p>',
      );
      const doc = new DOMParser().parseFromString(clean, 'text/html');
      expect(doc.querySelectorAll('input')).toHaveLength(1);
      expect(doc.querySelector('input')?.hasAttribute('checked')).toBe(true);
      expect(doc.querySelector('input')?.hasAttribute('disabled')).toBe(true);
      expect(clean).not.toContain('onclick');
      expect(doc.querySelector('p[data-type], p[data-checked]')).toBeNull();
    } finally {
      editor.destroy();
    }
  });
  it('preserves diagram images and Book/document links through visual editing and filters unsafe images', () => {
    const editor = new Editor({
      extensions: [
        StarterKit.configure({ link: { isAllowedUri: (url) => /^(https?:\/\/|\/(?!\/))/.test(url) } }),
        ResumeImage,
      ],
      content: markdownToHtml(
        '[Book](/Blog/book/project)\n\n[定稿](/Blog/resume?document=11111111-1111-4111-8111-111111111111)\n\n![主流程](https://example.com/flow.png)',
      ),
    });
    try {
      const exported = htmlToMarkdown(editor.getHTML());
      expect(exported).toContain('[Book](/Blog/book/project)');
      expect(exported).toContain('[定稿](/Blog/resume?document=11111111-1111-4111-8111-111111111111)');
      expect(exported).toContain('![主流程](https://example.com/flow.png)');
      editor.commands.setContent(markdownToHtml(exported));
      expect(editor.getHTML()).toContain('src="https://example.com/flow.png"');
      expect(
        cleanResumeHtml(
          '<img src="file:///secret.png"><img src="data:image/svg+xml,bad"><img src="https://user:pass@example.com/image.png">',
        ),
      ).not.toContain('<img');
    } finally {
      editor.destroy();
    }
  });
  it('preserves legacy template headings, contact text, dates and nested achievements', () => {
    const html = markdownToHtml(
      '# 示例姓名\n\n> <span class="icon">&#xe60f;</span> `123456`\n\n## &#xe80c; 教育经历\n\n<div class="entry-title"><h3>示例大学</h3><p>2020 - 2024</p></div>\n\n- **项目**\n    - 嵌套成果',
    );
    expect(html).toContain('<h1>示例姓名</h1>');
    expect(html).toContain('<h3>示例大学</h3>');
    expect(html).toContain('2020 - 2024');
    expect(html).toContain('<code>123456</code>');
    expect(html).not.toContain('\ue80c');
    const plain = htmlToMarkdown(html);
    expect(plain).toContain('### 示例大学');
    expect(plain).toContain('**项目**');
    expect(plain).toContain('嵌套成果');
  });
  it('round trips red, green, highlight, bold, links, underline and tables through the actual editor schema', () => {
    const input =
      '# 姓名\n\n<mark><strong>重点</strong></mark> <span style="color: red">红色</span> <span style="color: green">绿色</span> <u>下划线</u>\n\n[链接](https://example.com)\n\n| 项目 | 时间 |\n| --- | --- |\n| 后端 | 2026 |';
    const editor = new Editor({
      extensions: [StarterKit, TextStyle, Color, Highlight.configure({ multicolor: true }), TableKit],
      content: markdownToHtml(input),
    });
    try {
      const exported = htmlToMarkdown(editor.getHTML());
      editor.commands.setContent(markdownToHtml(exported));
      const result = editor.getHTML();
      const doc = new DOMParser().parseFromString(result, 'text/html');
      expect(doc.querySelector('mark strong, strong mark')?.textContent).toBe('重点');
      expect(Array.from(doc.querySelectorAll('span')).map((n) => n.style.color)).toEqual([
        'rgb(194, 65, 59)',
        'rgb(24, 121, 78)',
      ]);
      expect(doc.querySelector('u')?.textContent).toBe('下划线');
      expect(doc.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
      expect(doc.querySelectorAll('table tr')).toHaveLength(2);
    } finally {
      editor.destroy();
    }
  });
  it('colors only the selected text and supports undo', () => {
    const editor = new Editor({
      extensions: [StarterKit, TextStyle, Color, Highlight],
      content: '<p>负责系统开发</p>',
    });
    try {
      editor.chain().setTextSelection({ from: 3, to: 5 }).setColor(RED).setHighlight().run();
      expect(editor.getHTML()).toContain('负责<span');
      expect(editor.getHTML()).toContain('系统</mark>');
      expect(editor.getHTML()).toContain('开发</p>');
      editor.commands.setColor(GREEN);
      expect(editor.getHTML()).toContain('rgb(24, 121, 78)');
      editor.commands.unsetHighlight();
      expect(editor.getHTML()).not.toContain('<mark');
      expect(editor.commands.undo()).toBe(true);
    } finally {
      editor.destroy();
    }
  });
  it('removes scripts, embeds, unsafe URLs and non-document CSS from import and paste', () => {
    const html = cleanResumeHtml(
      '<script>alert(1)</script><iframe src="https://example.com"></iframe><img src=x onerror=alert(1)><p onclick="alert(1)" style="position:fixed; color: red; background-image: url(https://x)">正文</p><a href="javascript:alert(1)">恶意</a><a href="//example.com">相对</a>',
    );
    expect(html).not.toMatch(/script|iframe|<img|onerror|onclick|position|background-image|javascript|\/\/example/);
    expect(html).toContain('rgb(194, 65, 59)');
    expect(html).toContain('正文');
  });
  it('rejects malformed snapshots and oversized or invalid source', () => {
    expect(validResumeState({ version: 1, markdown: '简历' })).toBe(true);
    expect(validResumeState({ version: 1, markdown: '\0' })).toBe(false);
    expect(validResumeState({ version: 1, markdown: '字'.repeat(100001) })).toBe(false);
    expect(() =>
      validateResume({ user: { id: 'a', name: '', login: '' }, resume: { revision: 1, state: null, updatedAt: null } }),
    ).toThrow();
  });
});
