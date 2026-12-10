import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { CheckoutService } from './checkout.service.js';
import { CheckoutResponseDto } from './dto/checkout-response.dto.js';
import { CheckoutDto } from './dto/checkout.dto.js';
import { CreateCheckoutQuoteDto } from './dto/create-checkout-quote.dto.js';
import { CheckoutQuoteResponseDto } from './dto/checkout-quote-response.dto.js';
import { Throttle } from '@nestjs/throttler';
import { RATE_LIMIT_POLICIES } from '../common/rate-limit/rate-limit.config.js';

@UseGuards(JwtAuthGuard)
@Controller('checkout')
export class CheckoutController {
  constructor(private readonly checkoutService: CheckoutService) {}

  @Post('quote')
  @Throttle({
    default: {
      limit: RATE_LIMIT_POLICIES.checkoutQuote.limit,
      ttl: RATE_LIMIT_POLICIES.checkoutQuote.ttl,
    },
  })
  @HttpCode(HttpStatus.CREATED)
  createQuote(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateCheckoutQuoteDto,
  ): Promise<CheckoutQuoteResponseDto> {
    return this.checkoutService.createQuote(user.id, dto);
  }

  @Post()
  @Throttle({
    default: {
      limit: RATE_LIMIT_POLICIES.orderCreation.limit,
      ttl: RATE_LIMIT_POLICIES.orderCreation.ttl,
    },
  })
  @HttpCode(HttpStatus.CREATED)
  checkout(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CheckoutDto,
  ): Promise<CheckoutResponseDto> {
    return this.checkoutService.checkout(user.id, dto);
  }
}
