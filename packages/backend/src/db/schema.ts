import type { Connection, PoolConnection } from "mysql2/promise";
import { ensureUserVirtualKeysTable } from "./user-access-migration.js";
import { ensureVirtualKeyConcurrencySamplesTable } from "./virtual-key-concurrency-migration.js";

export async function createTables(connection?: Connection) {
  const conn = connection ?? await (await import("./connection.js")).getDatabase().getConnection();

  try {
    // 用户表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(255) PRIMARY KEY,
        username VARCHAR(255) NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role ENUM('admin','user') NOT NULL DEFAULT 'user' COMMENT '角色：admin=管理员，user=普通用户；首个用户由迁移/仓库层提升为 admin',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL,
        INDEX idx_username (username),
        INDEX idx_users_role (role)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 提供商表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS providers (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        base_url TEXT NOT NULL,
        protocol_mappings TEXT,
        api_key TEXT NOT NULL,
        model_mapping TEXT,
        enabled TINYINT DEFAULT 1,
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL,
        INDEX idx_enabled (enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 模型表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS models (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        provider_id VARCHAR(255),
        model_identifier VARCHAR(255) NOT NULL,
        is_virtual TINYINT DEFAULT 0,
        routing_config_id VARCHAR(255),
        expert_routing_id VARCHAR(255),
        enabled TINYINT DEFAULT 1,
        model_attributes TEXT,
        compression_config TEXT,
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL,
        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
        INDEX idx_models_provider (provider_id),
        INDEX idx_models_enabled (enabled),
        INDEX idx_models_is_virtual (is_virtual),
        INDEX idx_models_routing_config (routing_config_id),
        INDEX idx_models_compression_config (compression_config(255)),
        INDEX idx_models_expert_routing (expert_routing_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 虚拟密钥表
    await conn.query(`
	      CREATE TABLE IF NOT EXISTS virtual_keys (
	        id VARCHAR(255) PRIMARY KEY,
	        key_value VARCHAR(255) NOT NULL UNIQUE,
	        key_hash VARCHAR(255) NOT NULL UNIQUE,
	        name VARCHAR(255) NOT NULL,
	        provider_id VARCHAR(255),
	        model_id VARCHAR(255),
	        routing_strategy VARCHAR(50) DEFAULT 'single',
	        model_ids TEXT,
	        routing_config TEXT,
	        enabled TINYINT DEFAULT 1,
	        rate_limit INT,
	        max_concurrency INT DEFAULT NULL,
	        queue_enabled TINYINT DEFAULT 0,
	        queue_timeout_ms INT DEFAULT NULL,
	        max_queue_size INT DEFAULT NULL,
	        cache_enabled TINYINT DEFAULT 0,
	        disable_logging TINYINT DEFAULT 0,
	        context_budget_tokens BIGINT DEFAULT NULL,
	        image_compression_enabled TINYINT DEFAULT 0,
        intercept_zero_temperature TINYINT DEFAULT 0,
         zero_temperature_replacement DECIMAL(3,2) DEFAULT NULL,
         pii_protection_enabled TINYINT DEFAULT 0,
         context_normalization_enabled TINYINT DEFAULT 0,
        personal_owner_id VARCHAR(255) DEFAULT NULL COMMENT '个人专属密钥归属用户 users.id；NULL=普通密钥；创建后不可修改',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
	        updated_at BIGINT NOT NULL,
	        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE SET NULL,
	        FOREIGN KEY (model_id) REFERENCES models(id) ON DELETE SET NULL,
	        INDEX idx_virtual_keys_hash (key_hash),
	        INDEX idx_virtual_keys_value (key_value),
	        INDEX idx_virtual_keys_provider (provider_id),
	        INDEX idx_virtual_keys_model (model_id)
	      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
	    `);

    await ensureUserVirtualKeysTable(conn);
    await ensureVirtualKeyConcurrencySamplesTable(conn);

    // 系统配置表
    await conn.query(
      `
      CREATE TABLE IF NOT EXISTS system_config (
        ` +
        "`key`" +
        ` VARCHAR(255) PRIMARY KEY,
        value TEXT NOT NULL,
        description TEXT,
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `,
    );

    // API 请求日志表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS api_requests (
        id VARCHAR(255) PRIMARY KEY,
        virtual_key_id VARCHAR(255),
        provider_id VARCHAR(255),
        model VARCHAR(255),
        prompt_tokens INT DEFAULT 0,
        completion_tokens INT DEFAULT 0,
        total_tokens INT AS (prompt_tokens + completion_tokens) STORED,
        cached_tokens INT DEFAULT 0,
        status VARCHAR(50),
        response_time INT,
        tfft_ms INT DEFAULT NULL,
        tffb_ms INT DEFAULT NULL,
        error_message TEXT,
        request_body MEDIUMTEXT,
        response_body MEDIUMTEXT,
        request_params_json JSON DEFAULT NULL,
        response_meta_json JSON DEFAULT NULL,
        cache_hit TINYINT DEFAULT 0,
        request_type VARCHAR(50) DEFAULT 'chat',
        compression_original_tokens INT DEFAULT NULL,
        compression_saved_tokens INT DEFAULT NULL,
        run_id VARCHAR(255) DEFAULT NULL,
        session_id VARCHAR(256) DEFAULT NULL COMMENT '客户端显式会话标识（x-session-id 等），无则为 NULL',
        route_log_id VARCHAR(255) DEFAULT NULL COMMENT '关联 expert_routing_logs.id',
        route_tier VARCHAR(16) DEFAULT NULL COMMENT '命中档位 low/medium/high',
        ip VARCHAR(45) DEFAULT NULL,
        user_agent VARCHAR(500) DEFAULT NULL,
        created_at BIGINT NOT NULL,
        FOREIGN KEY (virtual_key_id) REFERENCES virtual_keys(id) ON DELETE SET NULL,
        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE SET NULL,
        INDEX idx_api_requests_created_at (created_at),
        INDEX idx_api_requests_virtual_key (virtual_key_id),
        INDEX idx_api_requests_provider (provider_id),
        INDEX idx_api_requests_status (status),
        INDEX idx_api_requests_ip_created_at (ip, created_at),
        INDEX idx_api_requests_run_id (run_id),
        INDEX idx_api_requests_session (session_id, created_at),
        INDEX idx_api_requests_route_log_id (route_log_id),
        INDEX idx_api_requests_vk_created_at (virtual_key_id, created_at),
        INDEX idx_api_requests_provider_created_at (provider_id, created_at),
        INDEX idx_api_requests_status_created_at (status, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS api_request_payloads (
        request_id VARCHAR(255) PRIMARY KEY,
        request_body MEDIUMTEXT,
        response_body MEDIUMTEXT,
        created_at BIGINT NOT NULL,
        FOREIGN KEY (request_id) REFERENCES api_requests(id) ON DELETE CASCADE,
        INDEX idx_api_request_payloads_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 路由配置表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS routing_configs (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        type VARCHAR(50) NOT NULL,
        config TEXT NOT NULL,
        enabled TINYINT DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        INDEX idx_type (type),
        INDEX idx_enabled (enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 专家路由配置表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS expert_routing_configs (
        id VARCHAR(255) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        enabled TINYINT DEFAULT 1,
        config TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        INDEX idx_expert_routing_configs_enabled (enabled),
        INDEX idx_expert_routing_configs_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 专家路由日志表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS expert_routing_logs (
        id VARCHAR(255) PRIMARY KEY,
        virtual_key_id VARCHAR(255),
        expert_routing_id VARCHAR(255) NOT NULL,
        request_hash VARCHAR(255) NOT NULL,
        classifier_model VARCHAR(255) DEFAULT NULL,
        classification_result VARCHAR(255) NOT NULL,
        selected_expert_id VARCHAR(255) NOT NULL,
        selected_expert_type VARCHAR(50) NOT NULL,
        selected_expert_name VARCHAR(255) NOT NULL,
        classification_time INT,
        created_at BIGINT NOT NULL,
        original_request MEDIUMTEXT,
        classifier_request MEDIUMTEXT,
        classifier_response MEDIUMTEXT,
        route_source VARCHAR(50) DEFAULT NULL COMMENT '分类来源: llm, fallback',
        prompt_tokens INT DEFAULT 0 COMMENT '原始请求预估Token',
        cleaned_content_length INT DEFAULT 0 COMMENT '清洗后用于分类的文本长度',
        difficulty VARCHAR(16) DEFAULT NULL COMMENT '路由难度: low/medium/high',
        intent_text MEDIUMTEXT NULL COMMENT '清洗后意图文本(截断,反馈回放用)',
        band VARCHAR(16) DEFAULT NULL COMMENT '难度分档',
        verdict_reused TINYINT(1) DEFAULT 0 COMMENT '是否复用缓存判定',
        classifier_time_ms INT DEFAULT NULL COMMENT '分类器耗时(毫秒)',
        FOREIGN KEY (virtual_key_id) REFERENCES virtual_keys(id) ON DELETE SET NULL,
        INDEX idx_expert_routing_logs_config (expert_routing_id),
        INDEX idx_expert_routing_logs_created_at (created_at),
        INDEX idx_expert_routing_logs_category (classification_result)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 专家路由会话绑定表（持久化，跨重启/副本可用）
    // 复合主键 (expert_routing_id, virtual_key_scope, session_id)；
    // virtual_key_scope 为虚拟密钥 ID 或非空匿名哨兵，避免 MySQL 可空唯一键产生重复匿名绑定。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS expert_routing_session_bindings (
        expert_routing_id VARCHAR(255) NOT NULL,
        virtual_key_scope VARCHAR(255) NOT NULL,
        session_id VARCHAR(256) NOT NULL,
        expert_id VARCHAR(255) NOT NULL,
        route_source VARCHAR(50) NOT NULL,
        difficulty VARCHAR(16) DEFAULT NULL COMMENT '绑定时的路由难度(可选)',
        tier VARCHAR(16) DEFAULT NULL COMMENT '绑定档位(escalate_only 锚点)',
        created_at BIGINT NOT NULL,
        last_seen_at BIGINT NOT NULL,
        idle_expires_at BIGINT NOT NULL,
        absolute_expires_at BIGINT NOT NULL,
        PRIMARY KEY (expert_routing_id, virtual_key_scope, session_id),
        INDEX idx_bindings_idle_expires (idle_expires_at),
        INDEX idx_bindings_absolute_expires (absolute_expires_at),
        INDEX idx_bindings_expert (expert_routing_id, expert_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 模型切换上下文规范化：每 (virtual_key_scope, session_id) 最近一次上下文指纹
    await conn.query(`
      CREATE TABLE IF NOT EXISTS session_context_bindings (
        virtual_key_scope VARCHAR(255) NOT NULL,
        session_id VARCHAR(256) NOT NULL,
        fingerprint CHAR(64) NOT NULL,
        protocol VARCHAR(50) NOT NULL,
        context_version INT NOT NULL DEFAULT 1,
        created_at BIGINT NOT NULL,
        last_seen_at BIGINT NOT NULL,
        idle_expires_at BIGINT NOT NULL,
        absolute_expires_at BIGINT NOT NULL,
        PRIMARY KEY (virtual_key_scope, session_id),
        INDEX idx_ctx_bindings_idle_expires (idle_expires_at),
        INDEX idx_ctx_bindings_absolute_expires (absolute_expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 模型切换上下文规范化：切换审计事件（不含清洗掉的 reasoning 原文）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS context_switch_events (
        id VARCHAR(255) PRIMARY KEY,
        virtual_key_id VARCHAR(255) DEFAULT NULL,
        session_id VARCHAR(256) NOT NULL,
        protocol VARCHAR(50) NOT NULL,
        source_fingerprint CHAR(64) DEFAULT NULL,
        target_fingerprint CHAR(64) NOT NULL,
        source_context_version INT DEFAULT NULL,
        target_context_version INT NOT NULL,
        strategy VARCHAR(50) NOT NULL,
        cleaned_blocks INT NOT NULL DEFAULT 0,
        cleaned_chars INT NOT NULL DEFAULT 0,
        reason VARCHAR(500) DEFAULT NULL,
        created_at BIGINT NOT NULL,
        INDEX idx_ctx_switch_events_vk_session (virtual_key_id, session_id, created_at),
        INDEX idx_ctx_switch_events_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS expert_routing_training_records (
        id VARCHAR(255) PRIMARY KEY,
        expert_routing_id VARCHAR(255) NOT NULL,
        input_hash CHAR(64) NOT NULL,
        input_text MEDIUMTEXT NOT NULL,
        local_result JSON DEFAULT NULL,
        classifier_revision VARCHAR(255) DEFAULT NULL,
        judge_prompt_version VARCHAR(100) NOT NULL,
        judge_model VARCHAR(255) DEFAULT NULL,
        judge_intent_label VARCHAR(255) NOT NULL,
        judge_confidence DECIMAL(5,4) NOT NULL,
        judge_reason TEXT DEFAULT NULL,
        final_intent_label VARCHAR(255) NOT NULL,
        final_expert_id VARCHAR(255) DEFAULT NULL,
        status ENUM('pending_review', 'accepted', 'rejected') NOT NULL DEFAULT 'pending_review',
        occurrence_count INT NOT NULL DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        reviewed_at BIGINT DEFAULT NULL,
        UNIQUE KEY uk_training_record_input (expert_routing_id, input_hash),
        INDEX idx_training_records_status (expert_routing_id, status, updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 成本映射规则表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS cost_mappings (
        id VARCHAR(255) PRIMARY KEY,
        pattern VARCHAR(255) NOT NULL,
        target_model VARCHAR(255) NOT NULL,
        priority INT DEFAULT 0,
        enabled TINYINT DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        INDEX idx_cost_mappings_pattern (pattern),
        INDEX idx_cost_mappings_enabled (enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 熔断器触发统计表（持久化存储每个 Provider 的触发次数）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS circuit_breaker_stats (
        provider_id VARCHAR(255) PRIMARY KEY,
        trigger_count INT NOT NULL DEFAULT 0,
        last_trigger_at BIGINT NOT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
        INDEX idx_circuit_breaker_trigger_count (trigger_count)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 熔断器触发事件表（记录每次触发的详细事件，用于时间范围统计）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS circuit_breaker_events (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        provider_id VARCHAR(255) NOT NULL,
        triggered_at BIGINT NOT NULL,
        FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
        INDEX idx_circuit_breaker_events_provider (provider_id),
        INDEX idx_circuit_breaker_events_time (triggered_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 备份记录表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS backup_records (
        id VARCHAR(255) PRIMARY KEY,
        backup_key VARCHAR(255) NOT NULL,
        backup_type ENUM('full', 'incremental') NOT NULL,
        includes_logs TINYINT DEFAULT 0,
        file_size BIGINT,
        file_hash VARCHAR(64),
        s3_key VARCHAR(500) NOT NULL,
        encryption_key_hash VARCHAR(64),
        status ENUM('pending', 'running', 'completed', 'failed') NOT NULL,
        started_at BIGINT,
        completed_at BIGINT,
        error_message TEXT,
        record_count INT,
        checksum VARCHAR(64),
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        INDEX idx_backup_records_status (status),
        INDEX idx_backup_records_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 恢复记录表
    await conn.query(`
      CREATE TABLE IF NOT EXISTS restore_records (
        id VARCHAR(255) PRIMARY KEY,
        backup_record_id VARCHAR(255) NOT NULL,
        restore_type ENUM('full', 'partial') NOT NULL,
        status ENUM('pending', 'running', 'completed', 'failed', 'rollback') NOT NULL,
        started_at BIGINT,
        completed_at BIGINT,
        error_message TEXT,
        backup_before_restore VARCHAR(255),
        changes_made JSON,
        rollback_data JSON,
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        FOREIGN KEY (backup_record_id) REFERENCES backup_records(id) ON DELETE CASCADE,
        INDEX idx_restore_records_status (status),
        INDEX idx_restore_records_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Agent Search：仓库快照（加密存储，24h 保留）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS repository_snapshots (
        id VARCHAR(255) PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL,
        virtual_key_id VARCHAR(255),
        source_type VARCHAR(50) NOT NULL DEFAULT 'pi_local_worktree',
        display_name VARCHAR(255),
        git_remote TEXT,
        head_commit VARCHAR(64),
        manifest_encrypted MEDIUMTEXT NOT NULL,
        dek_encrypted VARCHAR(512) NOT NULL,
        file_count INT NOT NULL DEFAULT 0,
        total_size BIGINT NOT NULL DEFAULT 0,
        storage_prefix VARCHAR(512) NOT NULL,
        status VARCHAR(32) NOT NULL DEFAULT 'uploading',
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        deleted_at BIGINT,
        INDEX idx_snapshots_user (user_id),
        INDEX idx_snapshots_status (status),
        INDEX idx_snapshots_expires (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Agent Search：检索 run
    await conn.query(`
      CREATE TABLE IF NOT EXISTS agent_search_runs (
        id VARCHAR(255) PRIMARY KEY,
        user_id VARCHAR(255) NOT NULL,
        virtual_key_id VARCHAR(255),
        plugin_id VARCHAR(255) NOT NULL,
        plugin_version VARCHAR(64) NOT NULL,
        plugin_digest VARCHAR(128) NOT NULL,
        source_type VARCHAR(32) NOT NULL,
        snapshot_id VARCHAR(255),
        public_git_url_encrypted TEXT,
        requested_ref VARCHAR(255),
        resolved_commit VARCHAR(64),
        query_encrypted MEDIUMTEXT NOT NULL,
        model_profile VARCHAR(128) NOT NULL,
        options_json TEXT COMMENT '通过插件声明校验的 run 参数（枚举值域，明文 JSON）',
        status VARCHAR(32) NOT NULL DEFAULT 'queued',
        result_encrypted MEDIUMTEXT,
        error_code VARCHAR(128),
        error_message TEXT,
        service_token_hash VARCHAR(128),
        created_at BIGINT NOT NULL,
        started_at BIGINT,
        completed_at BIGINT,
        expires_at BIGINT NOT NULL,
        cancellation_requested_at BIGINT,
        INDEX idx_runs_user (user_id),
        INDEX idx_runs_status (status),
        INDEX idx_runs_expires (expires_at),
        INDEX idx_runs_snapshot (snapshot_id),
        INDEX idx_runs_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Agent Search：run 事件（SSE 重放）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS agent_search_run_events (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        run_id VARCHAR(255) NOT NULL,
        seq INT NOT NULL,
        type VARCHAR(64) NOT NULL,
        payload_json TEXT,
        created_at BIGINT NOT NULL,
        UNIQUE KEY uq_agent_search_run_events_seq (run_id, seq),
        INDEX idx_agent_search_run_events_run (run_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Agent Search：用量（run 终态后保留，是匿名聚合指标）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS agent_search_usage (
        run_id VARCHAR(255) PRIMARY KEY,
        turn_count INT NOT NULL DEFAULT 0,
        tool_call_count INT NOT NULL DEFAULT 0,
        input_tokens BIGINT NOT NULL DEFAULT 0,
        output_tokens BIGINT NOT NULL DEFAULT 0,
        cost DECIMAL(12,6) NOT NULL DEFAULT 0,
        model_route_metadata TEXT,
        updated_at BIGINT NOT NULL,
        INDEX idx_agent_search_usage_updated (updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Worker Plugin Center：官方插件版本（不可变，id+version 唯一）
    await conn.query(`
      CREATE TABLE IF NOT EXISTS worker_plugins (
        id VARCHAR(255) NOT NULL,
        version VARCHAR(64) NOT NULL,
        digest VARCHAR(128) NOT NULL,
        name VARCHAR(100) NOT NULL,
        description VARCHAR(500),
        manifest_json MEDIUMTEXT NOT NULL,
        bundle_files_json MEDIUMTEXT NOT NULL,
        changelog TEXT,
        bundle_url VARCHAR(1024),
        signature VARCHAR(512),
        status VARCHAR(32) NOT NULL DEFAULT 'published',
        published_at BIGINT,
        deprecated_at BIGINT,
        revoked_at BIGINT,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (id, version),
        INDEX idx_worker_plugins_id (id),
        INDEX idx_worker_plugins_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Worker Plugin Center：用户启用状态与默认版本
    await conn.query(`
      CREATE TABLE IF NOT EXISTS user_plugin_enrollments (
        user_id VARCHAR(255) NOT NULL,
        plugin_id VARCHAR(255) NOT NULL,
        version VARCHAR(64) NOT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        is_default TINYINT(1) NOT NULL DEFAULT 0,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, plugin_id),
        INDEX idx_plugin_enrollments_plugin (plugin_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 系统告警已读标记：按 (user_id, 告警 code) 记录，铃铛据此过滤已确认的告警。
    // 旳行由仓库层按 read_at 过期清理。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS alert_reads (
        user_id VARCHAR(255) NOT NULL,
        code VARCHAR(64) NOT NULL,
        read_at BIGINT NOT NULL,
        PRIMARY KEY (user_id, code),
        INDEX idx_alert_reads_read_at (read_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 封锁桶 = (IP, 用户名)：共享出口 IP（NAT/反代）里一个用户名的失败不能封锁其它账号。
    // 到期只比较 locked_until 这个绝对时间戳，重启与多副本都不需要后台解锁任务。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS login_attempt_lockouts (
        ip VARCHAR(45) NOT NULL COMMENT '客户端 IP（可信代理网段内取 XFF 首项，否则取直连对端）',
        username VARCHAR(64) NOT NULL COMMENT '登录名规范化（小写、截断 64）；与 ip 组成封锁桶',
        failed_attempts INT NOT NULL DEFAULT 0 COMMENT '本轮连续失败次数；成功登录或封锁到期后重新计数',
        first_failed_at BIGINT NOT NULL DEFAULT 0 COMMENT '本轮首次失败时间戳(ms)',
        last_failed_at BIGINT NOT NULL DEFAULT 0 COMMENT '最近一次失败时间戳(ms)',
        locked_until BIGINT NOT NULL DEFAULT 0 COMMENT '封锁截止绝对时间戳(ms)，0=未封锁',
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (ip, username),
        INDEX idx_login_attempt_lockouts_last_failed (last_failed_at),
        INDEX idx_login_attempt_lockouts_locked_until (locked_until)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 与快照类告警不同：封锁事件是持久化事实，保留期内一直可见，直到该用户已读或被清理。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS login_lockout_events (
        id VARCHAR(64) PRIMARY KEY,
        code VARCHAR(64) NOT NULL UNIQUE COMMENT '每次封锁唯一，alert_reads 按用户记录已读',
        ip VARCHAR(45) NOT NULL COMMENT '触发封锁的客户端 IP',
        username VARCHAR(64) NOT NULL DEFAULT '' COMMENT '被封锁的登录名（规范化后）',
        failed_attempts INT NOT NULL,
        locked_until BIGINT NOT NULL COMMENT '封锁截止绝对时间戳(ms)',
        created_at BIGINT NOT NULL,
        INDEX idx_login_lockout_events_created_at (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // API 请求按天汇总表（支持 7 天外的统计查询，天边界为网关时区，默认 Asia/Shanghai）
    // Nullable 维度使用空字符串作为 sentinel 值以满足唯一键约束
    await conn.query(`
      CREATE TABLE IF NOT EXISTS api_request_daily_summaries (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        summary_date DATE NOT NULL COMMENT '网关时区的汇总日期',
        virtual_key_id VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'NULL 时存储空字符串',
        provider_id VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'NULL 时存储空字符串',
        model VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'NULL 时存储空字符串',
        request_count INT NOT NULL DEFAULT 0,
        success_count INT NOT NULL DEFAULT 0 COMMENT 'status 为成功状态的计数',
        error_count INT NOT NULL DEFAULT 0 COMMENT 'status 为非成功状态的计数',
        total_tokens BIGINT NOT NULL DEFAULT 0,
        prompt_tokens BIGINT NOT NULL DEFAULT 0,
        completion_tokens BIGINT NOT NULL DEFAULT 0,
        cached_tokens BIGINT NOT NULL DEFAULT 0,
        cache_hit_count INT NOT NULL DEFAULT 0 COMMENT 'cache_hit = 1 的计数',
        prompt_cache_hit_count INT NOT NULL DEFAULT 0 COMMENT 'cached_tokens > 0 的计数（即使用了 prompt cache）',
        total_response_time BIGINT NOT NULL DEFAULT 0 COMMENT '所有请求 response_time 总和(毫秒)',
        response_time_count INT NOT NULL DEFAULT 0 COMMENT '参与 total_response_time 统计的请求数',
        total_effective_time BIGINT NOT NULL DEFAULT 0 COMMENT '请求级有效响应时间总和：tffb_ms > 0 用 tffb_ms，否则回退 response_time(毫秒)',
        effective_time_count INT NOT NULL DEFAULT 0 COMMENT '参与 total_effective_time 统计的请求数',
        total_tffb_ms BIGINT NOT NULL DEFAULT 0 COMMENT 'tffb_ms >= 0 的总和(毫秒)',
        tffb_count INT NOT NULL DEFAULT 0 COMMENT 'tffb_ms >= 0 的请求数',
        total_output_speed DOUBLE NOT NULL DEFAULT 0 COMMENT '逐请求有效输出速度总和(tokens/s)',
        speed_count INT NOT NULL DEFAULT 0 COMMENT '有效输出速度样本数',
        last_used_at BIGINT NOT NULL DEFAULT 0 COMMENT '当日 MAX(created_at)',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE KEY uk_daily_summary_dimensions (summary_date, virtual_key_id, provider_id, model),
        INDEX idx_summary_date (summary_date),
        INDEX idx_summary_virtual_key (virtual_key_id, summary_date),
        INDEX idx_summary_provider (provider_id, summary_date),
        INDEX idx_summary_model (model, summary_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 小时级聚合表：精确滚动窗口的查询优化；边界部分小时由明细精确计算。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS api_request_hourly_summaries (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        bucket_hour BIGINT NOT NULL COMMENT 'UTC 毫秒整小时桶起点',
        virtual_key_id VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'NULL 时存储空字符串',
        provider_id VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'NULL 时存储空字符串',
        model VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'NULL 时存储空字符串',
        request_count INT NOT NULL DEFAULT 0,
        success_count INT NOT NULL DEFAULT 0 COMMENT 'status = success 的计数',
        error_count INT NOT NULL DEFAULT 0 COMMENT 'status != success 的计数',
        prompt_tokens BIGINT NOT NULL DEFAULT 0 COMMENT '仅 cache_hit = 0 的请求',
        completion_tokens BIGINT NOT NULL DEFAULT 0 COMMENT '仅 cache_hit = 0 的请求',
        total_tokens BIGINT NOT NULL DEFAULT 0 COMMENT '仅 cache_hit = 0 的请求',
        cached_tokens BIGINT NOT NULL DEFAULT 0 COMMENT '全部请求的 prompt cache tokens',
        cache_hit_count INT NOT NULL DEFAULT 0 COMMENT 'cache_hit = 1 的计数',
        prompt_cache_hit_count INT NOT NULL DEFAULT 0 COMMENT 'cached_tokens > 0 的计数',
        total_tffb_ms BIGINT NOT NULL DEFAULT 0 COMMENT 'tffb_ms >= 0 的总和(毫秒)',
        tffb_count INT NOT NULL DEFAULT 0 COMMENT 'tffb_ms >= 0 的请求数',
        total_response_time BIGINT NOT NULL DEFAULT 0 COMMENT 'response_time > 0 的总和(毫秒)',
        response_time_count INT NOT NULL DEFAULT 0 COMMENT 'response_time > 0 的请求数',
        total_output_speed DOUBLE NOT NULL DEFAULT 0 COMMENT '逐请求有效输出速度总和(tokens/s)，与 performance-metrics 同口径',
        speed_count INT NOT NULL DEFAULT 0 COMMENT '有效输出速度样本数',
        last_used_at BIGINT NOT NULL DEFAULT 0 COMMENT '桶内 MAX(created_at)',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        UNIQUE KEY uk_hourly_summary_dimensions (bucket_hour, virtual_key_id, provider_id, model),
        INDEX idx_hourly_bucket (bucket_hour),
        INDEX idx_hourly_vk (virtual_key_id, bucket_hour),
        INDEX idx_hourly_provider (provider_id, bucket_hour),
        INDEX idx_hourly_model (model, bucket_hour)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 模型每日 token 用量：按「客户端请求的模型名 models.name」累计，虚拟模型与它路由到的
    // 真实模型各自独立成行（api_requests.model 存的是解析后的真实模型，无法区分），
    // 因此额度计量必须单独落表。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS model_daily_usage (
        usage_date DATE NOT NULL COMMENT '网关时区自然日',
        model VARCHAR(255) NOT NULL COMMENT '客户端请求的模型名 models.name（额度计量单位）',
        consumed_tokens BIGINT NOT NULL DEFAULT 0 COMMENT 'prompt+completion 累计；命中缓存不打折，同样计入',
        request_count INT NOT NULL DEFAULT 0,
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        PRIMARY KEY (usage_date, model),
        INDEX idx_model_daily_usage_model (model, usage_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 每个用量批次只应用一次；未知结果的写入可用同一 batch_id 安全重试。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS model_daily_usage_batches (
        batch_id VARCHAR(64) PRIMARY KEY COMMENT '单次用量 flush 的幂等标识',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 取代 system_config 里的全局模型每日额度；旧表
    // model_daily_usage/model_daily_usage_batches 仅为保留历史数据。
    // 两个额度维度独立可空：NULL=该维度未设置；双 NULL 的行不应存在（仓库层
    // applyBulk 在双 NULL 时删除整行）。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS virtual_key_model_quotas (
        virtual_key_id VARCHAR(255) NOT NULL,
        model VARCHAR(255) NOT NULL COMMENT '客户端请求的模型名 models.name（额度计量单位）',
        limit_millions DECIMAL(12,3) NULL DEFAULT NULL COMMENT '网关时区自然日 token 上限（单位 M）；NULL=未设日额度',
        weekly_limit_millions DECIMAL(12,3) NULL DEFAULT NULL COMMENT '网关时区自然周（周一起算）token 上限（单位 M）；NULL=未设周额度',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        PRIMARY KEY (virtual_key_id, model),
        INDEX idx_vk_model_quotas_model (model),
        FOREIGN KEY (virtual_key_id) REFERENCES virtual_keys(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 与 model_daily_usage 同口径，但按虚拟密钥拆分各自的预算。保留滚动窗口
    // （当前为一周）的逐日行，供周额度求和；过期窗口由服务层调用 deleteBefore 清理。
    await conn.query(`
      CREATE TABLE IF NOT EXISTS virtual_key_model_daily_usage (
        usage_date DATE NOT NULL COMMENT '网关时区自然日',
        virtual_key_id VARCHAR(255) NOT NULL,
        model VARCHAR(255) NOT NULL COMMENT '客户端请求的模型名 models.name（额度计量单位）',
        consumed_tokens BIGINT NOT NULL DEFAULT 0 COMMENT 'prompt+completion 累计；命中缓存不打折，同样计入',
        request_count INT NOT NULL DEFAULT 0,
        daily_reset_tokens BIGINT NOT NULL DEFAULT 0,
        daily_reset_requests INT NOT NULL DEFAULT 0,
        weekly_reset_tokens BIGINT NOT NULL DEFAULT 0,
        weekly_reset_requests INT NOT NULL DEFAULT 0,
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        updated_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000),
        PRIMARY KEY (usage_date, virtual_key_id, model),
        INDEX idx_vk_model_daily_usage_model (model, usage_date),
        FOREIGN KEY (virtual_key_id) REFERENCES virtual_keys(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS virtual_key_model_daily_usage_batches (
        batch_id VARCHAR(64) PRIMARY KEY COMMENT '单次用量 flush 的幂等标识',
        created_at BIGINT NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } finally {
    if (!connection) (conn as PoolConnection).release();
  }
}
