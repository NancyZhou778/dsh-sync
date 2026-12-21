# fork 改动清单：DSH 0.3.x 设置路径、voice 组与 GitHub 主线同步

> 基线：`weibaohui/dsh-sync` 的 `main` @ `564b12d`（0.4.12）。本 fork 为双 Mac 自用；未向原仓库发 PR。

## 为什么改

- DSH 0.3.0-rc.4 的配置在 `$DSH_HOME/profiles/<profile>/cordis.patch.yml`（本机是 `~/.dsh/profiles/desktop/cordis.patch.yml`）。上游的 settings 组仍读写 `~/.dsh/settings.yaml`，该文件在 0.3.x 已不存在。
- 上游没有“语气档案”这一组。这次要把 `~/.dsh/guizang-design/voice.md` 与 `voice-corpus.md` 纳入同一个多机组，支持独立开关和策略。
- 上游把 `cordis.patch.yml` 同时归在 plugins 组，若 settings 也指向它会发生重复与互相覆盖；需要去重。
- 上游 `parseRepoUrl` 只支持 GitCode/Gitee 的 PR API。GitHub 会走 `pushed:true, prSkipped:true` 的假成功分支，同时把影子仓的 `lastSyncedCommit` 指到尚未合并的 main；实际 main 不前进。
- DSH 宿主进程内 `fetch` 到 api.github.com 可能超时，但本机 curl 走 GitHub-only 代理是通的；保存 GitHub 私有仓时需要对 `providerRepoInfo` 做回退。

## 改动点（`src/index.js`）

- 新设置 `syncVoice`（默认 `true`）与 `voiceStrategy`（默认 `union`）；schema、默认值、GET status、PUT settings 白名单、snapshotMirrorSpec、backupLayoutSpec、logicalSpec 全部接入。
- 新 `dshProfileDir()`：优先 `DSH_PROFILE_DIR`，否则 `$DSH_HOME/profiles/${DSH_PROFILE || 'desktop'}`。`defaultRoots().settingsFile` 改为该目录的 `cordis.patch.yml`；同步路径从 `settings/settings.yaml` 改为 `settings/cordis.patch.yml`（包括 first join 的 FETCH_HEAD 读取）。
- `syncSpec` 中 `plugins` 组 `includeFiles` 去掉 `cordis.patch.yml`，只留 `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml`，避免与 settings 重复。
- 新增 `voice` 组：来源 `$DSH_HOME/guizang-design/voice.md`、`voice-corpus.md`，写入仓库 `voice/voice.md`、`voice/voice-corpus.md`；支持 union/backup 等组策略开关。
- 设置保存时，宿主 profile patch 只接收 `hostPatch`（去掉 `token` 与 `webdavPassword`）；完整含密设置仍只写本机 `~/.dsh/dsh-sync/settings.json`（0600）。
- GitHub 无 PR 接口：同步分支 `sync/*` 已推送后，直接用 git 快进推送到配置的 branch（默认 `main`）。成功则 fetch/reset 基线、删除临时分支，返回 `{pushed:true, merged:true, via:'github-direct'}`；若分支保护拒绝，保留 sync 分支并返回 reason，不再谎称已合并。GitCode/Gitee PR 逻辑不变。
- `providerRepoInfo` 的 GitHub 分支先 fetch 8 秒；失败则用 `curl --config <0600临时文件>` 重试，令牌不进入 argv，代理取 env 或 `git config --global --get http.https://github.com.proxy`，临时目录在 finally 删除。

## UI 与 bundle（`client/index.js`、`client/bundle.js`）

- 新增 voice 开关与 voice 策略，设置读写加入 `syncVoice`/`voiceStrategy`；中英文标签加 `toggleVoice`。
- 用 `node scripts/build-client.mjs` 重新生成 `client/bundle.js`（未构建前打进去的是旧界面）。
- 旧版说明文案中仍有 `settings.yaml` 的措辞属于 cosmetic，功能路径以代码和本清单为准。

## 测试改动

- 旧测试里写死的 `settings/settings.yaml` 路径更新为 `settings/cordis.patch.yml`；`syncSpec`/`first join` 的期望同步更新。
- 新增 `test/voice-github.test.mjs`（3 个用例）：voice 组默认 union 与开关、backup/snapshot；`defaultRoots` 的 profile 路径与 voiceDir；GitHub remote 直接快进的 runPush。
- 验证：`node --check` 两个文件通过；`node scripts/build-client.mjs` 成功；完整测试最终一次 `--test-concurrency=1` 为 **100/100 pass**（26.765s）。首轮同命令有一次 120s timeout 把 multi-instance 的备份用例取消（0 断言失败），单跑该文件 5/5、全量复跑 100/100；作为未复现的 flake 如实记录。

## 临时 profile 实测（隔离，不碰真实 profile）

- 临时 `DSH_HOME`/profile：`dsh-sync-test`，用 `dsh plugin --profile dsh-sync-test add <本地 fork> -w` 装入；以 `--port 0 --no-open --host 127.0.0.1` 启动真实 dsh web。
- `GET /dsh-sync/api/status` 返回 `syncVoice:true`、`strategies.voice:union`；`GET diag` 的 `documentPath` 指向临时 profile 的 `cordis.patch.yml`（不是真实 desktop）。
- `PUT settings` 把 voice 关闭/backup → 状态改变、`settings.json` 与临时 profile patch 都写入 → 恢复 voice=true/union。
- 用哑令牌测试：`settings.json` 有 token，临时 profile 的 `cordis.patch.yml` 没有 token；随后 `token:null` 清除、状态 `hasToken:false`。
- 未在临时 profile 重放完整 Git push；该路径由新的 runPush 单测（用本地 bare repo 重写 GitHub URL，验证 main 快进、临时分支删除）覆盖。

## 已知限制 / 后续

- 仅按 DSH 0.3.0-rc.4 的 profile 路径适配并实测；更老或未来版本未验证。
- 上游 README/多数文案和部分注释仍写旧的 settings.yaml / 四组说法，未全量重写。
- `schemastery` 在临时本地 link 安装里缺失会打印 fallback 警告；真实 profile 安装时需确认依赖可用。
- 2026-12-21 已部署到真实 desktop profile 并替换旧 extras-sync；mnemon-sync 保持不动。

## 2026-12-21 部署与验收

- Fork 已推到 <https://github.com/NancyZhou778/dsh-sync> 的 `main`。最终代码提交：`9b28042528fa`（copyTree 跟随 symlink 技能目录）、`2c75691c4c42`（宿主文档晚于 settings.json 时仍保留 token / WebDAV 密码）；MacBook 的 desktop profile 以 link: 安装本目录。
- 回归：全量测试 101/101 pass；settings-persist 8/8。新增 symlink 回归用例：真实目录 + symlink，follow=true 应复制、follow=false 不复制、循环 symlink 应终止。
- 真实 profile 第一次 Git push 后 main 是 `6907cff657cd4e47b943c39d3757dbd36cdefb20`（2026-12-21T06:05:37Z）。树顶层 `.gitattributes` / `backup` / `skills` / `voice`，266 entries；skills/agents 24 个技能目录、176 个 blobs（补上了 19 个符号链接技能）；voice/voice.md 14362 B、voice/voice-corpus.md 78560 B 与本地 sha256 一致。
- 实配：GitHub；branch main；冲突处理 manual（不用 AI 自动合并）；skills union、voice union；settings backup、plugins backup（各机独立）；sessions 关闭；autoSync=true / 30 分钟；syncOnStartup=false。token 只在 `~/.dsh/dsh-sync/settings.json`（0600），不含在 host 的 cordis.patch.yml。
- 安全扫描：GitHub API tree + 浅 clone 未见 .env / credentials / sync-git.json / settings.json / sessions / attachments；token 值 0 命中，github_pat_ / ghp_ / PRIVATE KEY 0 命中。
- 旧 extras-sync 本地文件夹已改名 extras-sync-retired-20261221（历史留档），仓库默认分支改为 main；旧 extras-sync 分支保留为历史，不再写入。
- 未做：Mac mini 端安装/接续这个 fork；下一步见 04「Mac mini 接续（未做）」。
