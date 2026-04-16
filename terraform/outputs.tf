output "s3_bucket_id" {
  description = "Upload static files here: aws s3 sync ../public/ s3://<this_bucket>/"
  value       = aws_s3_bucket.site.id
}

output "cloudfront_domain_name" {
  description = "Target for DNS CNAME/alias until custom aliases are configured."
  value       = aws_cloudfront_distribution.site.domain_name
}

output "cloudfront_distribution_id" {
  description = "Use for cache invalidation after deploys."
  value       = aws_cloudfront_distribution.site.id
}

output "cloudfront_arn" {
  description = "Distribution ARN (for IAM or debugging)."
  value       = aws_cloudfront_distribution.site.arn
}
