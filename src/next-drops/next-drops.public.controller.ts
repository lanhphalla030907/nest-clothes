import { Controller, Get, NotFoundException } from '@nestjs/common';
import { NextDropService } from './next-drops.service.js';


@Controller('next-drops')
export class NextDropPublicController {
  constructor(private readonly nextDropService: NextDropService) {}

  @Get('active')
  async getActive() {
    const drop = await this.nextDropService.findPublished();
    if (drop === null) throw new NotFoundException('No published next drop');
    return drop;
  }
}
