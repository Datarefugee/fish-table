// The whole Railway project. Preview with `railway config plan`, then `railway config apply`.
// Railway does not read this file on deploy: a push to main only rebuilds the service.
import { bucket, defineRailway, github, postgres, project, ref, service } from 'railway/iac';

export default defineRailway(() => {
  const db = postgres('Postgres');
  const backups = bucket('backups', {
    region: 'iad', // cannot be changed later
    expiryRules: [{ prefix: 'fish-cannon/', days: 30 }],
  });

  const web = service('fish-table', {
    source: github('Datarefugee/fish-table', { branch: 'main' }),
    build: { builder: 'DOCKERFILE', dockerfilePath: 'Dockerfile' },
    healthcheck: '/api/health',
    healthcheckTimeout: 120,
    replicas: 1, // rate limits are counted per process
    // ALWAYS: "on failure" gives up after 10 tries, so a long database outage would leave the game down.
    deploy: { restartPolicyType: 'ALWAYS', drainingSeconds: 15 },
    env: {
      DATABASE_URL: db.env.DATABASE_URL,
      SESSION_SECRET: { generator: '${{secret(64)}}', isSealed: true }, // made once, on the first apply
      ADMIN_USERNAME: 'admin',
      CLIENT_IP_HEADER: 'X-Real-IP', // set by Railway's edge
      BACKUP_ENDPOINT: ref(backups, 'ENDPOINT'),
      BACKUP_REGION: ref(backups, 'REGION'),
      BACKUP_BUCKET: ref(backups, 'BUCKET'),
      BACKUP_ACCESS_KEY_ID: ref(backups, 'ACCESS_KEY_ID'),
      BACKUP_SECRET_ACCESS_KEY: ref(backups, 'SECRET_ACCESS_KEY'),
    },
  });

  return project('fish-cannon', {
    // Set by hand, so it never appears in this file.
    variables: { ignore: ['fish-table/ADMIN_PASSWORD'] },
    resources: [db, backups, web],
  });
});
