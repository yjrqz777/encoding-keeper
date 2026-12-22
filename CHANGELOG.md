# Change Log

All notable changes to the "encoding-keeper" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

## [0.0.10] - 2026-12-22

### 中文

- 简化资源管理器和编辑器菜单文案，并修正扩展清单中的编码记录命令分类。

### English

- Shorten Explorer and editor menu labels, and simplify the clear-record command title.

## [0.0.9] - 2026-12-22

### 中文

- 转码前检查字符是否能被目标编码无损表示，避免静默替换字符。
- 文件夹转码支持取消，并跳过 Git、VS Code、依赖、构建输出、覆盖率目录和符号链接。
- 编码记录文件格式错误或版本不受支持时，保留原文件并报告问题。
- 增加编辑器和资源管理器编码记录菜单，以及清除工作区全部记录的命令。
- 用编码转换和记录文件回归测试替换模板测试。

### English

- Prevent lossy conversion when the target encoding cannot represent all characters.
- Protect Git, VS Code, dependency, build-output, and coverage directories during folder conversion, and allow long conversions to be cancelled.
- Preserve encoding records when the record file is malformed or incompatible.
- Add editor and Explorer actions for recording and clearing encodings, plus a Command Palette entry for clearing all records.
- Replace the placeholder test with encoding and record-file regression tests.

## [0.0.8] - 2026-07-11

- Automatically restore remembered encodings for VS Code Git diff documents.
- Map virtual `git:` documents back to their corresponding workspace files.

## [0.0.7] - 2026-07-08

- Improve transcoding behavior by decoding valid UTF-8 source bytes before writing the target encoding.
- Close open editor tabs before converting files, then reopen the active file with the target encoding.
- Add repository contributor guidelines in `AGENTS.md`.
