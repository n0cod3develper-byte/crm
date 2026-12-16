import { jest } from '@jest/globals';

const post = jest.fn().mockResolvedValue({});

jest.unstable_mockModule('../graphMailClient.js', () => ({
  getGraphAccessToken: jest.fn().mockResolvedValue('token-de-prueba'),
  getGraphClient: jest.fn(() => ({
    api: jest.fn(() => ({ post })),
  })),
}));

jest.unstable_mockModule('../../../config/env.js', () => ({
  env: {
    GRAPH_TENANT_ID: 'tenant',
    GRAPH_CLIENT_ID: 'client',
    GRAPH_CLIENT_SECRET: 'secreto',
    GRAPH_SENDER_MAILBOX: 'notificaciones@ejemplo.com',
  },
}));

jest.unstable_mockModule('../../../utils/logger.js', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));

const { sendMail } = await import('../emailService.js');

describe('emailService.sendMail: Reply-To', () => {
  beforeEach(() => post.mockClear());

  test('incluye replyTo cuando se indica un responsable', async () => {
    const resultado = await sendMail({
      to: ['cliente@ejemplo.com'],
      subject: 'Alerta',
      htmlBody: '<p>Hola</p>',
      replyTo: 'responsable@ejemplo.com',
    });

    expect(resultado.success).toBe(true);
    const payload = post.mock.calls[0][0];
    expect(payload.message.replyTo).toEqual([
      { emailAddress: { address: 'responsable@ejemplo.com' } },
    ]);
  });

  test('omite replyTo si no se indica', async () => {
    await sendMail({ to: ['cliente@ejemplo.com'], subject: 'Alerta', htmlBody: '<p>Hola</p>' });

    const payload = post.mock.calls[0][0];
    expect(payload.message.replyTo).toBeUndefined();
  });
});
