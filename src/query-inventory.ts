// query-inventory.ts
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type Payment, type Order } from './generated/prisma/client.js';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});
const prisma = new PrismaClient({ adapter });

async function main() {
  try {
    // Find variant with SKU AFD
    const variant = await prisma.productVariant.findUnique({
      where: { sku: 'AFD' },
      include: {
        product: true,
        inventory: true,
      },
    });

    if (!variant) {
      console.log('Variant with SKU AFD not found');
      return;
    }

    console.log('=== VARIANT INFO ===');
    console.log('Variant ID:', variant.id);
    console.log('Product ID:', variant.productId);
    console.log('Product Name:', variant.product.name);
    console.log('SKU:', variant.sku);
    console.log('Price:', variant.price);
    console.log('isActive:', variant.isActive);
    console.log('');

    if (variant.inventory) {
      console.log('=== INVENTORY ===');
      console.log('Inventory ID:', variant.inventory.id);
      console.log('Quantity (on hand):', variant.inventory.quantity);
      console.log('Reserved Quantity:', variant.inventory.reservedQuantity);
      console.log('Available:', variant.inventory.quantity - variant.inventory.reservedQuantity);
      console.log('');
    } else {
      console.log('=== NO INVENTORY ROW ===');
      console.log('');
    }

    // Find all orders containing this variant
    const orderItems = await prisma.orderItem.findMany({
      where: { variantId: variant.id },
      include: {
        order: {
          include: {
            items: {
              where: { variantId: variant.id },
            },
            payments: {
              orderBy: { createdAt: 'desc' },
            },
            deliveryAssignments: {
              orderBy: { assignedAt: 'desc' },
            },
          },
        },
      },
    });

    // Group by order
    type OrderWithRelations = (typeof orderItems)[number]['order'];
    const ordersMap = new Map<string, { order: OrderWithRelations; totalQuantity: number }>();
    for (const item of orderItems) {
      const entry = ordersMap.get(item.order.id);
      if (entry) {
        entry.totalQuantity += item.quantity;
      } else {
        ordersMap.set(item.order.id, {
          order: item.order,
          totalQuantity: item.quantity,
        });
      }
    }

    console.log(`=== FOUND ${ordersMap.size} ORDER(S) WITH VARIANT AFD ===`);
    console.log('');

    let expectedReserved = 0;

    for (const [orderId, data] of ordersMap) {
      const order = data.order;
      const quantity = data.totalQuantity;

      console.log(`--- Order ${order.orderNumber} (${order.id}) ---`);
      console.log('  Status:', order.status);
      console.log('  Payment Method:', order.paymentMethod);
      console.log('  Total Quantity of AFD:', quantity);
      console.log('  Created At:', order.createdAt);
      console.log('  Updated At:', order.updatedAt);

      // Payment info
      if (order.payments.length > 0) {
        console.log('  Payments:');
        for (const payment of order.payments) {
          console.log(`    - Payment ${payment.id}:`);
          console.log(`      Status: ${payment.status}`);
          console.log(`      Provider: ${payment.provider}`);
          console.log(`      Transaction ID: ${payment.transactionId}`);
          console.log(`      Amount: ${payment.amount} ${payment.currency}`);
          console.log(`      Paid At: ${payment.paidAt}`);
          console.log(`      Created At: ${payment.createdAt}`);
        }
      } else {
        console.log('  Payments: None');
      }

      // Delivery info
      if (order.deliveryAssignments.length > 0) {
        console.log('  Delivery Assignments:');
        for (const assignment of order.deliveryAssignments) {
          console.log(`    - Assignment ${assignment.id}:`);
          console.log(`      Status: ${assignment.status}`);
          console.log(`      Assigned At: ${assignment.assignedAt}`);
          console.log(`      Started At: ${assignment.startedAt}`);
          console.log(`      Delivered At: ${assignment.deliveredAt}`);
          console.log(`      Ended At: ${assignment.endedAt}`);
        }
      } else {
        console.log('  Delivery Assignments: None');
      }

      // Determine if this order should hold reservation
      let holdsReservation = false;
      let reason = '';

      if (order.status === 'PENDING') {
        const hasPaidPayment = order.payments.some((p: Payment) => p.status === 'PAID');
        if (!hasPaidPayment) {
          holdsReservation = true;
          reason = 'PENDING order without verified payment';
        }
      } else if (order.status === 'CONFIRMED') {
        holdsReservation = true;
        reason = 'CONFIRMED order (paid, awaiting shipment)';
      } else if (order.status === 'PROCESSING') {
        holdsReservation = true;
        reason = 'PROCESSING order';
      } else if (order.status === 'SHIPPED') {
        holdsReservation = false;
        reason = 'SHIPPED - reservation committed';
      } else if (order.status === 'DELIVERED') {
        holdsReservation = false;
        reason = 'DELIVERED - reservation committed';
      } else if (order.status === 'CANCELLED') {
        holdsReservation = false;
        reason = 'CANCELLED - reservation released';
      }

      console.log(`  Holds Reservation: ${holdsReservation} (${reason})`);
      
      if (holdsReservation) {
        expectedReserved += quantity;
      }

      console.log('');
    }

    console.log('=== SUMMARY ===');
    console.log('Expected Reserved Quantity:', expectedReserved);
    
    if (variant.inventory) {
      console.log('Actual Reserved Quantity:', variant.inventory.reservedQuantity);
      console.log('Difference:', variant.inventory.reservedQuantity - expectedReserved);
      
      if (variant.inventory.reservedQuantity !== expectedReserved) {
        console.log('');
        console.log('!!! INCONSISTENCY DETECTED !!!');
        console.log(`Reserved quantity is ${variant.inventory.reservedQuantity - expectedReserved > 0 ? 'HIGHER' : 'LOWER'} than expected by ${Math.abs(variant.inventory.reservedQuantity - expectedReserved)} units`);
      } else {
        console.log('');
        console.log('Reserved quantity matches expected.');
      }
    }

  } catch (error) {
    console.error('Error:', error);
  } finally {
    await prisma.$disconnect();
  }
}

main();