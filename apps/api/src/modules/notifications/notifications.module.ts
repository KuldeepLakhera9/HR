import {
  Controller,
  Get,
  Patch,
  Param,
  Injectable,
  Module,
  UseGuards,
  Logger,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthenticatedUser } from '../auth/interfaces/auth.interface';
import { PrismaService } from '../../common/prisma/prisma.service';

export interface InternalNotification {
  id: string;
  userId?: string | null;
  organizationId: string;
  title: string;
  message: string;
  type?: string;
  link?: string | null;
  metadata?: any;
  createdAt: Date;
  isRead: boolean;
  idempotencyKey?: string | null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private notifications: InternalNotification[] = [];

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Internal in-app notification dispatch without paid external services.
   * Includes duplicate notification prevention via optional idempotencyKey.
   */
  async createNotification(data: {
    userId?: string | null;
    organizationId: string;
    title: string;
    message: string;
    type?: string;
    link?: string | null;
    metadata?: any;
    idempotencyKey?: string | null;
  }): Promise<InternalNotification> {
    // 1. Duplicate Notification Prevention
    if (data.idempotencyKey) {
      const existing = this.notifications.find(
        (n) =>
          n.organizationId === data.organizationId &&
          n.idempotencyKey === data.idempotencyKey &&
          (data.userId ? n.userId === data.userId : true),
      );
      if (existing) {
        this.logger.debug(
          `[Duplicate Notification Prevented] IdempotencyKey="${data.idempotencyKey}" already processed.`,
        );
        return existing;
      }
    }

    const notif: InternalNotification = {
      id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      userId: data.userId ?? null,
      organizationId: data.organizationId,
      title: data.title,
      message: data.message,
      type: data.type || 'INFO',
      link: data.link ?? null,
      metadata: data.metadata ?? null,
      createdAt: new Date(),
      isRead: false,
      idempotencyKey: data.idempotencyKey ?? null,
    };

    this.notifications.unshift(notif);
    // Keep internal buffer bounded
    if (this.notifications.length > 500) {
      this.notifications.pop();
    }

    this.logger.log(
      `[In-App Notification] Org=${data.organizationId} Title="${data.title}" Type=${data.type}`,
    );

    return notif;
  }

  async getNotifications(
    userId?: string,
    organizationId?: string,
    query?: { type?: string; isRead?: boolean; limit?: number },
  ) {
    const filtered = this.notifications.filter((n) => {
      if (organizationId && n.organizationId !== organizationId) return false;
      if (n.userId && userId && n.userId !== userId) return false;
      if (query?.type && n.type !== query.type) return false;
      if (query?.isRead !== undefined && n.isRead !== query.isRead) return false;
      return true;
    });

    const formattedDynamic = filtered.map((n) => ({
      id: n.id,
      title: n.title,
      message: n.message,
      type: n.type,
      time: this.formatRelativeTime(n.createdAt),
      isRead: n.isRead,
      metadata: n.metadata,
      link: n.link,
      idempotencyKey: n.idempotencyKey,
      createdAt: n.createdAt,
    }));

    // 2. Fetch real database-driven system events
    const realDbNotifications: any[] = [];

    if (organizationId) {
      try {
        // A. Real pending leave applications requiring approval
        const pendingLeaves = await this.prisma.leaveRequest.findMany({
          where: { organizationId, status: 'SUBMITTED' },
          include: { employee: true, leaveType: true },
          orderBy: { createdAt: 'desc' },
          take: 5,
        });

        for (const req of pendingLeaves) {
          const emp = req.employee as any;
          const lt = req.leaveType as any;
          realDbNotifications.push({
            id: `leave-req-${req.id}`,
            title: 'Pending Leave Application',
            message: `${emp?.displayName || 'Employee'} submitted a ${lt?.name || 'Leave'} request.`,
            type: 'LEAVE',
            time: this.formatRelativeTime(req.createdAt),
            isRead: false,
            metadata: { leaveRequestId: req.id },
            link: '/leave',
            idempotencyKey: `leave-${req.id}`,
            createdAt: req.createdAt,
          });
        }

        // B. Real active attendance exceptions (late arrivals, missing checkouts)
        const recentExceptions = await this.prisma.attendanceException.findMany({
          where: { organizationId, resolved: false },
          include: {
            employee: true,
          },
          orderBy: { createdAt: 'desc' },
          take: 5,
        });

        for (const exc of recentExceptions) {
          const empName = exc.employee?.displayName || 'Employee';
          const excLabel =
            exc.exceptionType === 'LATE_ARRIVAL'
              ? 'Late Arrival Recorded'
              : exc.exceptionType === 'MISSING_CHECKOUT'
                ? 'Missing Check-Out'
                : 'Attendance Regularization Needed';

          realDbNotifications.push({
            id: `att-exc-${exc.id}`,
            title: excLabel,
            message: `${empName}: ${excLabel.toLowerCase()} on ${new Date(exc.createdAt).toLocaleDateString()}.`,
            type: 'ATTENDANCE',
            time: this.formatRelativeTime(exc.createdAt),
            isRead: false,
            metadata: { exceptionId: exc.id },
            link: '/attendance',
            idempotencyKey: `exc-${exc.id}`,
            createdAt: exc.createdAt,
          });
        }
      } catch (err: any) {
        this.logger.warn(`Failed to fetch database notifications: ${err?.message}`);
      }
    }

    const combined = [...formattedDynamic, ...realDbNotifications];
    const limit = query?.limit ? Number(query.limit) : 50;
    return combined.slice(0, limit);
  }

  async markRead(id: string, _userId?: string) {
    const notif = this.notifications.find((n) => n.id === id);
    if (notif) {
      notif.isRead = true;
    }
    return { id, isRead: true };
  }

  async markAllRead(userId?: string, organizationId?: string) {
    let count = 0;
    for (const n of this.notifications) {
      if (organizationId && n.organizationId !== organizationId) continue;
      if (userId && n.userId && n.userId !== userId) continue;
      if (!n.isRead) {
        n.isRead = true;
        count++;
      }
    }
    return { count, success: true };
  }

  clearForTesting() {
    this.notifications = [];
  }

  private formatRelativeTime(date: Date): string {
    const diffSecs = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
    if (diffSecs < 60) return 'Just now';
    const diffMins = Math.floor(diffSecs / 60);
    if (diffMins < 60) return `${diffMins} min${diffMins > 1 ? 's' : ''} ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours} hour${diffHours > 1 ? 's' : ''} ago`;
    const diffDays = Math.floor(diffHours / 24);
    return `${diffDays} day${diffDays > 1 ? 's' : ''} ago`;
  }
}

@ApiTags('Notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'Get current user notifications' })
  async getNotifications(@CurrentUser() user?: AuthenticatedUser) {
    const data = await this.notificationsService.getNotifications(user?.id, user?.organizationId);
    return {
      message: 'Notifications retrieved',
      data,
    };
  }

  @Patch('read-all')
  @ApiOperation({ summary: 'Mark all notifications as read for current user' })
  async markAllRead(@CurrentUser() user?: AuthenticatedUser) {
    const data = await this.notificationsService.markAllRead(user?.id, user?.organizationId);
    return {
      message: 'All notifications marked as read',
      data,
    };
  }

  @Patch(':id/read')
  @ApiOperation({ summary: 'Mark specific notification as read' })
  async markRead(@Param('id') id: string, @CurrentUser() user?: AuthenticatedUser) {
    const data = await this.notificationsService.markRead(id, user?.id);
    return {
      message: `Notification ${id} marked as read`,
      data,
    };
  }
}

@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
