import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://kalanje_app:app_dev_password@localhost:5432/kalanje_test',
      DATABASE_ADMIN_URL: process.env.TEST_DATABASE_ADMIN_URL ?? 'postgres://kalanje:kalanje@localhost:5432/kalanje_test',
      UPLOAD_DIR: '/tmp/kalanje-test-uploads', MFA_REQUIRED_ROLES: '', WORKERS_ENABLED: 'false',
    },
    testTimeout: 30000, hookTimeout: 120000, fileParallelism: false,
  },
});
