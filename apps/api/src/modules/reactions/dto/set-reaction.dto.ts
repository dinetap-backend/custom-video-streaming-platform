import { IsIn } from "class-validator";

export class SetReactionDto {
  @IsIn(["LIKE", "DISLIKE"])
  type!: "LIKE" | "DISLIKE";
}
