import { ServiceBusClient } from '@azure/service-bus';

// 환경변수 (값은 local.env / BE_ENV 에만 넣고 Git에는 이름만 올린다)
//   SERVICEBUS_CONNECTION_STRING  Service Bus 네임스페이스 연결 문자열
//   SERVICEBUS_QUEUE_NAME         큐 이름 (기본 inference-jobs)
const QUEUE_NAME = process.env.SERVICEBUS_QUEUE_NAME || 'inference-jobs';

let client = null;
let sender = null;

function getClient() {
  if (!client) {
    const conn = process.env.SERVICEBUS_CONNECTION_STRING;
    if (!conn) throw new Error('SERVICEBUS_CONNECTION_STRING 이 설정되지 않았습니다.');
    client = new ServiceBusClient(conn);
  }
  return client;
}

// 작업 한 건을 큐에 넣는다. 메시지에는 jobId만 담고, 나머지는 DB에서 읽는다.
export async function sendJobMessage(jobId) {
  if (!sender) sender = getClient().createSender(QUEUE_NAME);
  await sender.sendMessages({ messageId: jobId, body: { jobId } });
}

// 워커용 수신기 (peekLock: 처리 후 complete 해야 큐에서 지워짐)
export function createJobReceiver() {
  // 처리 중에는 잠금을 자동으로 연장한다 (최대 10분). ML 합성이 오래 걸려도 같은 작업이 또 시작되지 않게
  return getClient().createReceiver(QUEUE_NAME, {
    receiveMode: 'peekLock',
    maxAutoLockRenewalDurationInMs: 10 * 60 * 1000,
  });
}

export async function closeQueue() {
  await sender?.close();
  await client?.close();
  sender = null;
  client = null;
}