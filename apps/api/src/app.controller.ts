import { Controller, Get } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Public } from './modules/auth/decorators/public.decorator';

@ApiTags('Root')
@Public()
@Controller()
export class AppController {
  @Get()
  @ApiOperation({ summary: 'API Root & Discovery' })
  getRoot() {
    return {
      success: true,
      name: 'PeopleOS Enterprise HRMS REST API',
      status: 'operational',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      links: {
        health: '/api/v1/health',
        auth: '/api/v1/auth/login',
        docs: '/api/docs',
      },
    };
  }
}
