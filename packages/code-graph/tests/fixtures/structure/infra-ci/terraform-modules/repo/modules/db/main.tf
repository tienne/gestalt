variable "vpc_id" {
  type = string
}

resource "aws_db_instance" "this" {
  identifier = "db-${var.vpc_id}" // 이 주석은 읽지 않는다
}

output "endpoint" {
  value = aws_db_instance.this.endpoint
}
