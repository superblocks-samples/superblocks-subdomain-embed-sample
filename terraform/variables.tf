variable "aws_region" {
  type        = string
  description = "Region for S3 bucket and other regional resources (CloudFront ACM cert must still be in us-east-1)."
  default     = "us-east-1"
}

variable "project_name" {
  type        = string
  description = "Short prefix for resource names (letters, numbers, hyphen)."
  default     = "sb-subdomain-embed"
}

variable "acm_certificate_arn" {
  type        = string
  description = "ACM certificate ARN in us-east-1 for CloudFront (e.g. arn:aws:acm:us-east-1:123:certificate/...). Leave empty to use the default *.cloudfront.net hostname only (no custom aliases)."
  default     = ""
}

variable "cloudfront_aliases" {
  type        = list(string)
  description = "Alternate domain names for CloudFront (e.g. [\"apps.example.com\", \"*.apps.example.com\"] — wildcards must be covered by your ACM SANs)."
  default     = []
}

variable "price_class" {
  type        = string
  description = "CloudFront price class: PriceClass_100, PriceClass_200, or PriceClass_All."
  default     = "PriceClass_100"
}
