import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../../auth/guards/roles.guard.js';
import { DeliveryService } from '../../delivery/delivery.service.js';
import { AdminCodReconciliationQueryDto } from '../../delivery/dto/admin-cod-reconciliation-query.dto.js';
import { AdminCodReconciliationRunDetailDto } from '../../delivery/dto/admin-cod-reconciliation-run-detail.dto.js';
import { ManualReconciliationTriggerDto } from '../../delivery/dto/manual-reconciliation-trigger.dto.js';
import { ReconciliationRunDetailQueryDto } from '../../delivery/dto/reconciliation-run-detail-query.dto.js';
import { ReconciliationRunHistoryQueryDto } from '../../delivery/dto/reconciliation-run-history-query.dto.js';
import { ReconciliationService } from '../../delivery/reconciliation.service.js';
import type { CodReconciliationRun } from '../../generated/prisma/client.js';
import { Role } from '../../generated/prisma/enums.js';


@Controller('admin/cod-reconciliation')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminCodReconciliationController {
  constructor(
    private readonly deliveryService: DeliveryService,
    private readonly reconciliationService: ReconciliationService,
  ) {}


  @Get()
  findAll(@Query() query: AdminCodReconciliationQueryDto) {
    return this.deliveryService.getCodReconciliationRecords(query);
  }


  @Get('summary')
  summary(@Query() query: AdminCodReconciliationQueryDto) {
    return this.deliveryService.getCodReconciliationSummary(query);
  }


  @Get(['uncollected', 'uncollected-orders'])
  uncollected(@Query() query: AdminCodReconciliationQueryDto) {
    return this.deliveryService.getUncollectedDeliveredCodOrders(query);
  }

 
  @Get('discrepancies')
  discrepancies(@Query() query: AdminCodReconciliationQueryDto) {
    return this.deliveryService.getCodReconciliationDiscrepancies(query);
  }

  
  @Get(['by-staff', 'staff'])
  byStaff(@Query() query: AdminCodReconciliationQueryDto) {
    return this.deliveryService.getCodReconciliationByStaff(query);
  }


  @Get(['by-period', 'period'])
  byPeriod(@Query() query: AdminCodReconciliationQueryDto) {
    return this.deliveryService.getCodReconciliationByPeriod(query);
  }

  @Get('runs')
  async findRuns(@Query() query: ReconciliationRunHistoryQueryDto) {
    const history = await this.reconciliationService.getRunHistory({
      page: query.page,
      limit: query.limit,
      status: query.status,
      triggerType: query.triggerType,
      startDate: query.startDate
        ? new Date(`${query.startDate}T00:00:00.000Z`)
        : undefined,
      endDate: query.endDate
        ? this.endOfUtcDate(query.endDate)
        : undefined,
    });

    return {
      ...history,
      items: history.items.map((run) => this.sanitizeRunError(run)),
    };
  }

  @Get('runs/:id')
  async findRun(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ReconciliationRunDetailQueryDto,
  ) {
    const result = await this.reconciliationService.getRunDetail(
      id,
      query.page,
      query.limit,
    );

    return AdminCodReconciliationRunDetailDto.fromResult({
      ...result,
      run: this.sanitizeRunError(result.run),
      page: query.page,
      limit: query.limit,
    });
  }

  @Post('runs/trigger')
  async triggerRun(
    @Body() body: ManualReconciliationTriggerDto = new ManualReconciliationTriggerDto(),
  ) {
    if (!body || typeof body !== 'object') {
      throw new BadRequestException('Request body must be an object');
    }

    let windowStart: Date | undefined;
    let windowEnd: Date | undefined;

    if (body.date) {
      windowStart = new Date(`${body.date}T00:00:00.000Z`);
      windowEnd = new Date(windowStart);
      windowEnd.setUTCDate(windowEnd.getUTCDate() + 1);
    } else if (body.windowStart && body.windowEnd) {
      windowStart = new Date(body.windowStart);
      windowEnd = new Date(body.windowEnd);
    }

    const result = await this.reconciliationService.triggerManualReconciliation(
      windowStart,
      windowEnd,
    );

    return {
      ...result,
      run: this.sanitizeRunError(result.run),
    };
  }

  private endOfUtcDate(date: string): Date {
    const end = new Date(`${date}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    end.setUTCMilliseconds(end.getUTCMilliseconds() - 1);
    return end;
  }

  private sanitizeRunError(run: CodReconciliationRun): CodReconciliationRun {
    return {
      ...run,
      errorMessage: run.status === 'failed' ? 'Reconciliation failed' : null,
    };
  }
}
