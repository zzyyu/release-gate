# 在 Railway 部署 ReleaseGate

使用 `zzyyu/release-gate` 仓库的 Dockerfile，运行一个服务实例并挂载一块 SQLite 卷。

1. 建立 Railway 项目和一个使用本仓库根目录 Dockerfile 的服务。使用开 PR 的分支预览，禁止让预览覆盖现有项目。
2. 给服务挂一个持久卷，挂载点为 /data；把健康检查设置为 /healthz，副本数保持 1。生成 Railway 公网 HTTPS 域名，目标端口为 8080。
3. 在 Railway 服务 Variables 设置 DESK_REQUIRE_VOLUME=1，以及至少 16 位的随机 DESK_ADMIN_PASSWORD。不要把口令提交到仓库或写进 Docker 镜像。DESK_MCP_TOKEN 和 DESK_GITHUB_READ_TOKEN 均是可选。若不是 Railway 生成的域名，显式设置实际 HTTPS origin（DESK_ORIGIN）。应用默认使用 RAILWAY_PUBLIC_DOMAIN 拼出 origin。
4. 部署完成后，从公网检查 /healthz、登录和建版本。在不删除卷的前提下重启，再确认数据还在。日常维护需要备份 SQLite；不要把一块卷同时挂给两个服务实例。

容器在启动时给 Railway 以 root 挂载的卷设置目录权限，随后 Rust 进程以 UID 10001 运行。开启 DESK_REQUIRE_VOLUME 后，意外缺卷会启动失败，不会把评审记录悄悄写入临时文件系统。
