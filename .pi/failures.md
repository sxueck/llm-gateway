# 安全与数据完整性回归

- 个人密钥绑定：数据库按列排序规则匹配 ID，应用层按客户端原始字符串查找归属，可能与数据库返回的行不一致。修正为在绑定事务中校验实际锁定的密钥行，按其规范 ID 写入；个人密钥列表也要求归属与绑定相符。回归：`packages/backend/src/db/repositories/user-virtual-key.repository.test.ts` 的 `authorizes the locked row`，以及 `packages/e2e/tests/personal-workspace.e2e.spec.ts` 的混合绑定整单拒绝。
