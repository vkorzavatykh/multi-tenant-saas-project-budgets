import { Injectable } from '@nestjs/common';

/** The current time. Tests replace it to fix "today" (CALC-04). */
@Injectable()
export class Clock {
  now(): Date {
    return new Date();
  }
}
