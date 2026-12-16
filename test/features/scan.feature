Feature: Scanning Jobs.cz

  Scenario: Classify the backlog before visiting paginated search results
    Given the backlog contains 1 posting
    When I scan for 25 jobs
    Then the scan should finish
    And the backlog should be classified before Jobs.cz is contacted
    And 5 postings should be downloaded and 4 should be ready
    And the provider should use the result page's next link without refetching duplicate details
    When I paste a description for the posting that needs details
    And I scan for 25 jobs
    Then the scan should finish
    And 5 postings should be downloaded and 5 should be ready

  Scenario: A full budget is used entirely on the backlog
    Given the backlog contains 26 postings
    When I scan for 25 jobs
    Then the scan should finish
    And Jobs.cz should not have been contacted
    And 26 postings should be downloaded and 25 should be ready

  Scenario: Keep work from earlier pages when the provider fails
    Given the second result page is rate limited
    When I scan for 25 jobs
    Then the scan should stop with "HTTP 429"
    And 3 postings should be downloaded and 2 should be ready
    When the rate limit is lifted and I scan again
    Then the scan should finish
    And 4 postings should be downloaded and 3 should be ready

  Scenario: Resume an interrupted scan after reopening JobFinder
    Given the backlog contains 1 posting
    And a scan was interrupted before shutdown
    When I reopen JobFinder
    Then the scan should stop with "Scan interrupted"
    When I scan for 25 jobs
    Then the scan should finish
    And 5 postings should be downloaded and 4 should be ready
