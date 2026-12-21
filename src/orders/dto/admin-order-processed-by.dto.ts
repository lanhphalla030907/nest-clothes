/**
 * The cashier who processed a POS order, limited to safe identity fields.
 *
 * `null` is returned for non-POS orders or for historical POS orders that were
 * created before cashier attribution was recorded. The name is never inferred
 * from the customer account.
 */
export class AdminOrderProcessedByDto {
  id: string;
  firstName: string;
  lastName: string;
  role: string;

  static fromEntity(
    cashier:
      | {
          id: string;
          firstName: string;
          lastName: string;
          role: string;
        }
      | null
      | undefined,
  ): AdminOrderProcessedByDto | null {
    if (!cashier) {
      return null;
    }

    const dto = new AdminOrderProcessedByDto();
    dto.id = cashier.id;
    dto.firstName = cashier.firstName;
    dto.lastName = cashier.lastName;
    dto.role = cashier.role;
    return dto;
  }
}
