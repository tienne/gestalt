# resource "aws_s3_bucket" "commented" {}
provider "aws" {
  region = var.region
}

provider "aws" {
  alias  = "west"
  region = "us-west-2"
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "instance_count" {
  type = number
}

locals {
  name_prefix = "app-${var.region}"
  tags = {
    Name = local.name_prefix
  }
}

resource "aws_vpc" "main" {
  cidr_block = "10.0.0.0/16"
}

resource "aws_subnet" "public" {
  count  = var.instance_count
  vpc_id = aws_vpc.main.id
}

data "aws_ami" "ubuntu" {
  most_recent = true
}

resource "aws_instance" "web" {
  ami       = data.aws_ami.ubuntu.id
  subnet_id = aws_subnet.public[0].id
  tags      = local.tags
  user_data = <<-EOT
    #!/bin/bash
    echo "{ not hcl"
  EOT

  lifecycle {
    create_before_destroy = true
  }

  depends_on = [aws_vpc.main]
}

module "db" {
  source = "./modules/db"
  vpc_id = aws_vpc.main.id
}

module "bucket" {
  source  = "terraform-aws-modules/s3-bucket/aws"
  version = "4.1.0"
}

output "instance_ip" {
  value = aws_instance.web.public_ip
}

output "db_endpoint" {
  value     = module.db.endpoint
  sensitive = true
}
