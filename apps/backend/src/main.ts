import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LIMITE_CORPO_REQUISICAO_BYTES } from '@azit/utils';
import { AppModule } from './app.module';

// Bootstrap com Fastify (Doc 4 §4.2). Prefixo global api/v1, CORS restrito ao frontend.
async function bootstrap() {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // bodyLimit: o padrão do Fastify é 1 MB — foto de celular em base64 passa disso e
    // voltava 413 sem mensagem ("Operação não permitida", caso real 22/09). Os PDFs
    // de contrato do legado (16 páginas assinadas) também passam de 1 MB.
    // 18/12: o limite sai de @azit/utils (100 MB por arquivo, em base64) — o mesmo
    // número que a tela usa para barrar antes de enviar.
    // trustProxy (13/11, doc 06 §2.5): atrás do Traefik/Swarm o req.ip era o IP do
    // proxy — o limite por IP e o registro de acessos precisam do IP do cliente
    // (X-Forwarded-For). O backend não é exposto fora da rede do Swarm.
    new FastifyAdapter({ logger: true, bodyLimit: LIMITE_CORPO_REQUISICAO_BYTES, trustProxy: true }),
    // Corpo cru em req.rawBody: o webhook da Meta é autenticado pela assinatura
    // HMAC do corpo exatamente como chegou (doc 02 §23.4).
    { rawBody: true },
  );

  const configService = app.get(ConfigService);
  const port = configService.get<number>('port', 3001);
  const frontendUrl = configService.get<string>('frontendUrl');
  // Fatura Azit (doc 02 §32.2): o mini-app público chama só /publico/*, mas o
  // navegador exige a origem liberada no CORS.
  const faturaPublicaUrl = configService.get<string>('faturaPublicaUrl');
  const origens = [...new Set([frontendUrl, faturaPublicaUrl].filter((o): o is string => !!o))];
  if (!faturaPublicaUrl) {
    new Logger('Bootstrap').error('FATURA_PUBLICA_URL ausente: os links da Fatura Azit NÃO serão montados e a página pública não passa no CORS. Confira o stack (deploy/azit-stack.swarm.yml) e publique de novo.');
  }

  // Métodos explícitos: o default do adapter não incluía PATCH/DELETE, e o
  // preflight do navegador bloqueava essas operações (curl não faz preflight).
  app.enableCors({
    origin: origens,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  });
  app.setGlobalPrefix('api/v1');

  await app.listen(port, '0.0.0.0');
  console.log(`Backend rodando em http://localhost:${port}/api/v1`);
}

void bootstrap();
