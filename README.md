# 部署只读监控台

当前仅提供监控台，小程序业务 API 尚未实现。

安装 Node.js 22，在仓库根目录执行以下命令安装依赖。

```sh
npm ci --ignore-scripts
```

## 连接 PostgreSQL

1. 准备已有场次数据且表结构与 [schema.sql](sql/schema.sql) 一致的数据库。新建测试库时，先在空库执行 `psql -v ON_ERROR_STOP=1 -d 数据库名 -f sql/schema.sql`，再导入场次数据。
2. 在运行环境中设置 `BAO_DATABASE_URL` 为只读连接串，设置 `BAO_EVENT_ID` 为目标场次的 `events.id`。账号需要 [统计查询](monitor/snapshot.sql) 所用表的读取权限和 `preview_acts` 的执行权限。
3. 运行 `npm run monitor`，在同一台机器打开 [监控台](http://127.0.0.1:4080)。如需更换端口，启动前设置 `BAO_MONITOR_PORT`。

仅做本地演示时，跳过数据库配置，保持 `BAO_DATABASE_URL` 和 `BAO_EVENT_ID` 均未设置，直接运行 `npm run monitor`。
