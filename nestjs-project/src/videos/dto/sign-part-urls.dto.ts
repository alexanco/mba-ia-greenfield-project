import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Max,
  Min,
} from 'class-validator';
import { VIDEO_LIMITS } from '../videos.constants';

export class SignPartUrlsDto {
  /**
   * Up to 20 part numbers, starting at 1, without repetition
   * @example [1, 2]
   */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(VIDEO_LIMITS.MAX_PART_URLS_PER_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(VIDEO_LIMITS.MAX_PART_COUNT, { each: true })
  part_numbers: number[];
}
