import { z } from 'zod';
import type { FlowProducer, Job } from 'bullmq';
import * as email from '../jobs/email.js';

/**
 * Parent/child job flow example using BullMQ FlowProducer.
 *
 * The children ('charge' and 'email') run first; once both finish,
 * the parent ('order') runs and can read their return values with
 * `await job.getChildrenValues()`.
 */
export const ORDER_QUEUE = 'order';
export const CHARGE_QUEUE = 'charge';

export const orderPayload = z.object({
  orderId: z.string().min(1),
  amountCents: z.number().int().positive(),
  customerEmail: z.string().email(),
});
export type OrderPayload = z.infer<typeof orderPayload>;

export const chargePayload = z.object({
  orderId: z.string().min(1),
  amountCents: z.number().int().positive(),
});
export type ChargePayload = z.infer<typeof chargePayload>;

export async function processCharge(job: Job<ChargePayload>): Promise<{ charged: true; orderId: string; amountCents: number }> {
  const data = chargePayload.parse(job.data);
  return { charged: true, orderId: data.orderId, amountCents: data.amountCents };
}

export async function processOrder(
  job: Job<OrderPayload>,
): Promise<{ orderId: string; fulfilled: true; children: Record<string, unknown> }> {
  const data = orderPayload.parse(job.data);
  const children = await job.getChildrenValues();
  return { orderId: data.orderId, fulfilled: true, children };
}

export async function enqueueOrderFlow(flowProducer: FlowProducer, input: OrderPayload) {
  const data = orderPayload.parse(input);
  return flowProducer.add({
    name: ORDER_QUEUE,
    queueName: ORDER_QUEUE,
    data,
    opts: { jobId: `order-${data.orderId}` },
    children: [
      {
        name: CHARGE_QUEUE,
        queueName: CHARGE_QUEUE,
        data: { orderId: data.orderId, amountCents: data.amountCents },
        opts: { jobId: `charge-${data.orderId}`, failParentOnFailure: true },
      },
      {
        name: email.name,
        queueName: email.name,
        data: {
          to: data.customerEmail,
          subject: `Order ${data.orderId} received`,
          body: `Thanks for your order ${data.orderId}.`,
        },
        opts: { jobId: `order-email-${data.orderId}` },
      },
    ],
  });
}
