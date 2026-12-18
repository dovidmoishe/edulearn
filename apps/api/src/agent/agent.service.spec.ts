import { Test, TestingModule } from '@nestjs/testing';
import { AgentService } from './agent.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { RemindersService } from 'src/reminders/reminders.service';

describe('AgentService', () => {
  let service: AgentService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentService,
        { provide: CloudinaryService, useValue: {} },
        { provide: RemindersService, useValue: {} },
      ],
    }).compile();

    service = module.get<AgentService>(AgentService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });
});
