import { DomainError } from '@/domain/errors';
import { errorResponse } from '@/shared/protocol/api';

export function POST() {
  return errorResponse(new DomainError('NOT_FOUND', '接口已退役', 404, true));
}
